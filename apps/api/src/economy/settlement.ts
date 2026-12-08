import { PoolClient } from 'pg';
import { loadBalance } from '../config/balance';
import { buildRetailParams, settleRetail as simulateRetail } from '../retail/retail.math';
import { accrueOverhead, payOverhead } from '../executives/executives.math';
import { creditInventoryById, creditMoney, debitMoney, executiveBonusBp } from './economy';
import { collectPeriod, EstadoEmprestimo, ratingFor, Termos } from '../finance/finance.math';

/**
 * Liquidação preguiçosa da empresa: aplica tudo que venceu desde a última vez.
 * Idempotente. Deve ser chamada dentro de transação, com a empresa já travada (lockCompany).
 *   1. obras (construção/upgrade) concluídas viram nível novo;
 *   2. produção concluída entra no estoque;
 *   3. abundância de jazidas decai com o tempo;
 *   4. lojas vendem da prateleira para a demanda do varejo (em horas inteiras);
 *   5. pesquisa vencida vira concluída (libera qualidade);
 *   6. empréstimos: parcelas vencidas são cobradas e o rating é atualizado.
 */
export async function settleCompany(client: PoolClient, companyId: string): Promise<void> {
  await settleConstructions(client, companyId);
  await settleOverhead(client, companyId);
  await settleProduction(client, companyId);
  await settleAbundance(client, companyId);
  await settleRetail(client, companyId);
  await settleResearch(client, companyId);
  await settleLoans(client, companyId);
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
        RETURNING building_id, to_level, ends_at
     )
     UPDATE buildings b SET level = d.to_level, status = 'pronto', ready_at = COALESCE(b.ready_at, d.ends_at), updated_at = now()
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

/**
 * Overhead: salário/hora de prédios que não produzem (loja, laboratório: tipo sem receita de produção)
 * e de executivos, desde o último acerto. Paga o que o caixa cobre; o resto vira atraso.
 * Prédios produtivos continuam pagando salário só pelo tempo de produção (fase 3).
 */
async function settleOverhead(client: PoolClient, companyId: string): Promise<void> {
  const { rows: parts } = await client.query<{ rate: number; seconds: number }>(
    `SELECT bt.salary_per_hour_cents AS rate,
            EXTRACT(EPOCH FROM (now() - GREATEST(c.overhead_settled_at, b.ready_at))) AS seconds
       FROM buildings b
       JOIN companies c ON c.id = b.company_id
       JOIN building_types bt ON bt.id = b.building_type_id
      WHERE b.company_id = $1 AND b.status = 'pronto' AND b.ready_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.building_type_id = bt.id)
     UNION ALL
     SELECT er.salary_per_hour_cents AS rate,
            EXTRACT(EPOCH FROM (now() - GREATEST(c.overhead_settled_at, ce.hired_at))) AS seconds
       FROM company_executives ce
       JOIN executive_roles er ON er.id = ce.role_id
       JOIN companies c ON c.id = ce.company_id
      WHERE ce.company_id = $1`,
    [companyId],
  );
  const { rows: co } = await client.query<{ money: number; carry: number; arrears: number }>(
    `SELECT money_cents AS money, overhead_carry AS carry, overhead_arrears_cents AS arrears FROM companies WHERE id = $1`,
    [companyId],
  );
  const rateSeconds = parts.reduce((s, p) => s + Number(p.rate) * Math.max(0, Number(p.seconds)), 0);
  const acc = accrueOverhead(rateSeconds, Number(co[0].carry));
  const pay = payOverhead(Number(co[0].money), Number(co[0].arrears), acc.due);
  if (pay.paid > 0) await debitMoney(client, companyId, pay.paid, 'overhead', { atraso: pay.arrears });
  await client.query(
    `UPDATE companies SET overhead_settled_at = now(), overhead_carry = $2, overhead_arrears_cents = $3, updated_at = now() WHERE id = $1`,
    [companyId, acc.carry, pay.arrears],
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
  const bonusBp = await executiveBonusBp(client, companyId, 'varejo');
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
          bonusBp,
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

interface LoanRow {
  id: string;
  installments: number;
  total_cents: number;
  installment_cents: number;
  last_installment_cents: number;
  scheduled: number;
  balance_cents: number;
  overdue_cents: number;
  missed_periods: number;
  defaulted: boolean;
  ever_missed: boolean;
  status: 'ativo' | 'quitado';
  late_seconds: number;
}

/**
 * Empréstimos: cobra cada período vencido desde o último acerto do contrato (um período por parcela).
 * O caixa paga o vencido; o que falta vira atraso. Até 60 períodos por liquidação; o resto fica para a próxima.
 * Depois atualiza o rating da empresa a partir do histórico de contratos.
 */
async function settleLoans(client: PoolClient, companyId: string): Promise<void> {
  const cfg = loadBalance().financas;
  const periodSeconds = cfg.periodoParcelaHoras * 3600;
  const { rows: loans } = await client.query<LoanRow>(
    `SELECT id, installments, total_cents, installment_cents, last_installment_cents, scheduled, balance_cents,
            overdue_cents, missed_periods, defaulted, ever_missed, status,
            EXTRACT(EPOCH FROM (now() - next_due_at)) AS late_seconds
       FROM loans
      WHERE company_id = $1 AND status = 'ativo' AND next_due_at <= now()
      ORDER BY created_at, id FOR UPDATE`,
    [companyId],
  );
  if (loans.length) {
    let money = Number((await client.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [companyId])).rows[0].m);
    for (const l of loans) {
      const terms: Termos = {
        total: Number(l.total_cents),
        installment: Number(l.installment_cents),
        last: Number(l.last_installment_cents),
        installments: l.installments,
      };
      const periods = Math.min(60, Math.floor(Number(l.late_seconds) / periodSeconds) + 1);
      let st: EstadoEmprestimo = {
        balance: Number(l.balance_cents),
        overdue: Number(l.overdue_cents),
        scheduled: l.scheduled,
        missed: l.missed_periods,
        defaulted: l.defaulted,
        everMissed: l.ever_missed,
        status: l.status,
      };
      for (let i = 0; i < periods && st.status === 'ativo'; i++) {
        const r = collectPeriod(st, terms, money, cfg.periodosAtrasoParaInadimplencia);
        st = r.state;
        if (r.paid > 0) {
          await debitMoney(client, companyId, r.paid, 'parcela_emprestimo', { emprestimo: l.id });
          money -= r.paid;
        }
      }
      await client.query(
        `UPDATE loans SET scheduled = $2, balance_cents = $3, overdue_cents = $4, missed_periods = $5,
                defaulted = $6, ever_missed = $7, status = $8,
                next_due_at = next_due_at + make_interval(hours => $9)
          WHERE id = $1`,
        [l.id, st.scheduled, st.balance, st.overdue, st.missed, st.defaulted, st.everMissed, st.status, periods * cfg.periodoParcelaHoras],
      );
    }
  }
  await updateRating(client, companyId);
}

/** Rating a partir do histórico de empréstimos. Persiste só se mudou. */
async function updateRating(client: PoolClient, companyId: string): Promise<void> {
  const { rows } = await client.query<{ defaults: number; paid_total: number; paid_clean: number }>(
    `SELECT COUNT(*) FILTER (WHERE defaulted)::int AS defaults,
            COUNT(*) FILTER (WHERE status = 'quitado')::int AS paid_total,
            COUNT(*) FILTER (WHERE status = 'quitado' AND NOT ever_missed)::int AS paid_clean
       FROM loans WHERE company_id = $1`,
    [companyId],
  );
  const rating = ratingFor({ defaults: rows[0].defaults, paidTotal: rows[0].paid_total, paidClean: rows[0].paid_clean });
  await client.query(
    'UPDATE companies SET credit_rating = $2, updated_at = now() WHERE id = $1 AND credit_rating IS DISTINCT FROM $2',
    [companyId, rating],
  );
}
