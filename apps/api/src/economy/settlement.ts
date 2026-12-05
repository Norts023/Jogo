import { PoolClient } from 'pg';
import { loadBalance } from '../config/balance';
import { creditInventoryById } from './economy';

/**
 * Liquidação preguiçosa da empresa: aplica tudo que venceu desde a última vez.
 * Idempotente. Deve ser chamada dentro de transação, com a empresa já travada (lockCompany).
 *   1. obras (construção/upgrade) concluídas viram nível novo;
 *   2. produção concluída entra no estoque;
 *   3. abundância de jazidas decai com o tempo.
 */
export async function settleCompany(client: PoolClient, companyId: string): Promise<void> {
  await settleConstructions(client, companyId);
  await settleProduction(client, companyId);
  await settleAbundance(client, companyId);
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
