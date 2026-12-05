import { PoolClient } from 'pg';
import { loadBalance } from '../config/balance';
import { buildRetailParams, settleRetail as simulateRetail } from '../retail/retail.math';
import { creditInventoryById, creditMoney } from './economy';

/**
 * Liquidação preguiçosa da empresa: aplica tudo que venceu desde a última vez.
 * Idempotente. Deve ser chamada dentro de transação, com a empresa já travada (lockCompany).
 *   1. obras (construção/upgrade) concluídas viram nível novo;
 *   2. produção concluída entra no estoque;
 *   3. abundância de jazidas decai com o tempo;
 *   4. lojas vendem da prateleira para a demanda do varejo (em horas inteiras);
 *   5. pesquisa vencida vira concluída (libera qualidade).
 */
export async function settleCompany(client: PoolClient, companyId: string): Promise<void> {
  await settleConstructions(client, companyId);
  await settleProduction(client, companyId);
  await settleAbundance(client, companyId);
  await settleRetail(client, companyId);
  await settleResearch(client, companyId);
}

/** Pesquisa cujo prazo venceu vira concluída. O limite de qualidade é derivado dela (companyMaxQuality). */
async function settleResearch(client: PoolClient, companyId: string): Promise<void> {
  await client.query(
    `UPDATE company_research SET status = 'concluido' WHERE company_id = $1 AND status = 'ativo' AND ends_at <= now()`,
    [companyId],
  );
}

async function settleConstructions(client: PoolClient, companyId: string): Promise<void> {
  await client.query(
    `WITH done AS (
       UPDATE construction_jobs SET status = 'concluido'
        WHERE company_id = $1 AND status = 'ativo' AND ends_at <= now()
        RETURNING building_id, to_level
     )
     UPDATE buildings b SET level = d.to_level, status = 'pronto', updated_at = now()
       FROM done d WHERE b.id = d.building_id`,
    [companyId],
  );
}

async function settleProduction(client: PoolClient, companyId: string): Promise<void> {
  const { rows } = await client.query<{ id: string; resource_id: number; quality: number; quantity: number }>(
    `UPDATE production_jobs SET status = 'concluido'
      WHERE company_id = $1 AND status = 'ativo' AND ends_at <= now()
      RETURNING id, resource_id, quality, quantity`,
    [companyId],
  );
  for (const r of rows) {
    await creditInventoryById(client, companyId, r.resource_id, r.quality, r.quantity, 'producao', r.id);
  }
}

async function settleAbundance(client: PoolClient, companyId: string): Promise<void> {
  const perDay = loadBalance().producao.decaimentoAbundanciaPorDia;
  await client.query(
    `UPDATE buildings b
        SET abundance = GREATEST(0, b.abundance - $2 * EXTRACT(EPOCH FROM (now() - b.abundance_updated_at)) / 86400),
            abundance_updated_at = now()
       FROM building_types bt
      WHERE bt.id = b.building_type_id AND bt.has_abundance
        AND b.company_id = $1 AND b.abundance_updated_at < now()`,
    [companyId, perDay],
  );
}

interface RetailRow {
  id: string;
  price_cents: number;
  shelf_quantity: number;
  saturation: number;
  sales_carry: number;
  hours_elapsed: number;
  level: number;
  reference_price_cents: number;
  units_per_day_per_level: number;
}

/**
 * Vendas do varejo. Trava as prateleiras da empresa e avança cada uma em horas inteiras
 * desde `simulated_until`. A fração de hora fica para a próxima liquidação, então nada é contado duas vezes.
 * A receita entra no caixa em um único lançamento de ledger.
 */
async function settleRetail(client: PoolClient, companyId: string): Promise<void> {
  const cfg = loadBalance().varejo;
  const { rows } = await client.query<RetailRow>(
    `SELECT l.id, l.price_cents, l.shelf_quantity, l.saturation, l.sales_carry,
            EXTRACT(EPOCH FROM (now() - l.simulated_until)) / 3600 AS hours_elapsed,
            b.level, r.reference_price_cents, rd.units_per_day_per_level
       FROM retail_listings l
       JOIN companies c ON c.id = l.company_id
       JOIN buildings b ON b.id = l.building_id
       JOIN resources r ON r.id = l.resource_id
       JOIN retail_demand rd ON rd.resource_id = l.resource_id AND rd.realm_id = c.realm_id
      WHERE l.company_id = $1
      FOR UPDATE OF l`,
    [companyId],
  );

  let revenueTotal = 0;
  for (const r of rows) {
    const hours = Math.floor(r.hours_elapsed);
    if (hours <= 0) continue;
    const res = simulateRetail(
      buildRetailParams(
        {
          unitsPerDayPerLevel: r.units_per_day_per_level,
          level: r.level,
          priceCents: r.price_cents,
          referencePriceCents: r.reference_price_cents,
        },
        cfg,
      ),
      { shelf: r.shelf_quantity, saturation: r.saturation, carry: r.sales_carry },
      hours,
    );
    await client.query(
      `UPDATE retail_listings
          SET shelf_quantity = $2, saturation = $3, sales_carry = $4,
              sold_total = sold_total + $5, revenue_total_cents = revenue_total_cents + $6,
              simulated_until = simulated_until + ($7 * interval '1 hour'), updated_at = now()
        WHERE id = $1`,
      [
        r.id,
        res.shelf,
        Math.round(res.saturation * 10000) / 10000,
        Math.round(res.carry * 1000000) / 1000000,
        res.sold,
        res.revenueCents,
        hours,
      ],
    );
    if (res.sold > 0) {
      await client.query(
        `INSERT INTO retail_shelf_movements (listing_id, delta, balance_after, reason) VALUES ($1, $2, $3, 'venda')`,
        [r.id, -res.sold, res.shelf],
      );
    }
    revenueTotal += res.revenueCents;
  }
  if (revenueTotal > 0) await creditMoney(client, companyId, revenueTotal, 'venda_varejo', { lojas: rows.length });
}
