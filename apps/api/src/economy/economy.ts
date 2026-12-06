import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';

/**
 * Operações econômicas atômicas. Todas recebem o `client` de uma transação
 * (Db.withTransaction) e devem ser chamadas depois de `lockCompany`.
 * Ordem de locks em todo o sistema: empresa -> estoque -> demais linhas.
 */

export interface CompanyLock {
  id: string;
  money: number;
  companyLevel: number;
}

/** Trava a linha da empresa (FOR UPDATE) e confirma que pertence ao usuário. */
export async function lockCompany(client: PoolClient, userId: string, companyId: string): Promise<CompanyLock> {
  const { rows } = await client.query<{ id: string; money_cents: number; company_level: number }>(
    'SELECT id, money_cents, company_level FROM companies WHERE id = $1 AND user_id = $2 FOR UPDATE',
    [companyId, userId],
  );
  if (!rows[0]) throw new NotFoundException('Empresa não encontrada');
  return { id: rows[0].id, money: rows[0].money_cents, companyLevel: rows[0].company_level };
}

/** Debita caixa. Falha se o saldo não cobrir (CHECK money_cents >= 0 também protege). */
export async function debitMoney(
  client: PoolClient,
  companyId: string,
  amount: number,
  kind: string,
  metadata: Record<string, unknown> = {},
): Promise<number> {
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`debitMoney: valor inválido ${amount}`);
  const { rows } = await client.query<{ money_cents: number }>(
    `UPDATE companies SET money_cents = money_cents - $2, updated_at = now()
      WHERE id = $1 AND money_cents >= $2
      RETURNING money_cents`,
    [companyId, amount],
  );
  if (!rows[0]) throw new UnprocessableEntityException('Caixa insuficiente');
  await client.query(
    `INSERT INTO transactions_ledger (company_id, kind, amount_cents, balance_after_cents, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [companyId, kind, -amount, rows[0].money_cents, JSON.stringify(metadata)],
  );
  return rows[0].money_cents;
}

export async function creditMoney(
  client: PoolClient,
  companyId: string,
  amount: number,
  kind: string,
  metadata: Record<string, unknown> = {},
): Promise<number> {
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`creditMoney: valor inválido ${amount}`);
  if (amount === 0) {
    const { rows } = await client.query<{ money_cents: number }>('SELECT money_cents FROM companies WHERE id = $1', [companyId]);
    return rows[0].money_cents;
  }
  const { rows } = await client.query<{ money_cents: number }>(
    `UPDATE companies SET money_cents = money_cents + $2, updated_at = now()
      WHERE id = $1 RETURNING money_cents`,
    [companyId, amount],
  );
  await client.query(
    `INSERT INTO transactions_ledger (company_id, kind, amount_cents, balance_after_cents, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [companyId, kind, amount, rows[0].money_cents, JSON.stringify(metadata)],
  );
  return rows[0].money_cents;
}

export type MaterialNeeds = Record<string, number>; // slug do recurso -> quantidade

/**
 * Debita materiais (qualidade 0). Falha listando o que está faltando.
 * Não usa FOR UPDATE aqui (não pode em lado nulo de LEFT JOIN): a serialização
 * vem do lockCompany que o chamador já executou.
 */
export async function debitMaterials(
  client: PoolClient,
  companyId: string,
  needs: MaterialNeeds,
  reason: string,
  ref: string,
  quality = 0,
): Promise<void> {
  const slugs = Object.keys(needs).filter((s) => needs[s] > 0);
  if (slugs.length === 0) return;
  const { rows } = await client.query<{ slug: string; resource_id: number; quantity: number }>(
    `SELECT r.slug, r.id AS resource_id, COALESCE(i.quantity, 0) AS quantity
       FROM resources r
       LEFT JOIN inventory i ON i.resource_id = r.id AND i.company_id = $1 AND i.quality = $3
      WHERE r.slug = ANY($2)
      ORDER BY r.id`,
    [companyId, slugs, quality],
  );
  const have = new Map(rows.map((r) => [r.slug, r]));
  const missing = slugs.filter((s) => (have.get(s)?.quantity ?? 0) < needs[s]);
  if (missing.length) {
    const detail = missing.map((s) => `${s} (faltam ${needs[s] - (have.get(s)?.quantity ?? 0)})`).join(', ');
    throw new UnprocessableEntityException(`Materiais insuficientes: ${detail}`);
  }
  for (const slug of slugs) {
    const row = have.get(slug)!;
    const newQty = row.quantity - needs[slug];
    await client.query(
      `INSERT INTO inventory (company_id, resource_id, quality, quantity) VALUES ($1, $2, $3, $4)
       ON CONFLICT (company_id, resource_id, quality) DO UPDATE SET quantity = EXCLUDED.quantity`,
      [companyId, row.resource_id, quality, newQty],
    );
    await client.query(
      `INSERT INTO inventory_movements (company_id, resource_id, quality, delta, balance_after, reason, ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [companyId, row.resource_id, quality, -needs[slug], newQty, reason, ref],
    );
  }
}

/** Credita materiais (qualidade 0). Usado no kit inicial e no reembolso. */
export async function creditMaterials(
  client: PoolClient,
  companyId: string,
  amounts: MaterialNeeds,
  reason: string,
  ref: string,
): Promise<void> {
  for (const [slug, qty] of Object.entries(amounts)) {
    if (qty <= 0) continue;
    const { rows } = await client.query<{ id: number }>('SELECT id FROM resources WHERE slug = $1', [slug]);
    if (!rows[0]) throw new Error(`creditMaterials: recurso desconhecido ${slug}`);
    const { rows: upd } = await client.query<{ quantity: number }>(
      `INSERT INTO inventory (company_id, resource_id, quality, quantity) VALUES ($1, $2, 0, $3)
       ON CONFLICT (company_id, resource_id, quality) DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity
       RETURNING quantity`,
      [companyId, rows[0].id, qty],
    );
    await client.query(
      `INSERT INTO inventory_movements (company_id, resource_id, quality, delta, balance_after, reason, ref)
       VALUES ($1, $2, 0, $3, $4, $5, $6)`,
      [companyId, rows[0].id, qty, upd[0].quantity, reason, ref],
    );
  }
}

/** Credita estoque por id de recurso e qualidade, com linha de auditoria. */
export async function creditInventoryById(
  client: PoolClient,
  companyId: string,
  resourceId: number,
  quality: number,
  quantity: number,
  reason: string,
  ref: string,
): Promise<number> {
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error(`creditInventoryById: quantidade inválida ${quantity}`);
  const { rows } = await client.query<{ quantity: number }>(
    `INSERT INTO inventory (company_id, resource_id, quality, quantity) VALUES ($1, $2, $3, $4)
     ON CONFLICT (company_id, resource_id, quality) DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity
     RETURNING quantity`,
    [companyId, resourceId, quality, quantity],
  );
  await client.query(
    `INSERT INTO inventory_movements (company_id, resource_id, quality, delta, balance_after, reason, ref)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [companyId, resourceId, quality, quantity, rows[0].quantity, reason, ref],
  );
  return rows[0].quantity;
}

/** Maior qualidade liberada pelas pesquisas concluídas da empresa (Q0 se nenhuma). */
export async function companyMaxQuality(client: PoolClient, companyId: string): Promise<number> {
  const { rows } = await client.query<{ q: number }>(
    `SELECT COALESCE(MAX(p.quality_grant), 0)::int AS q
       FROM company_research cr JOIN research_projects p ON p.id = cr.project_id
      WHERE cr.company_id = $1 AND cr.status = 'concluido'`,
    [companyId],
  );
  return rows[0].q;
}

/** Bônus somado dos executivos contratados de um tipo ('producao' | 'varejo' | 'pesquisa'), em basis points. */
export async function executiveBonusBp(client: PoolClient, companyId: string, kind: string): Promise<number> {
  const { rows } = await client.query<{ bp: number }>(
    `SELECT COALESCE(SUM(er.bonus_bp), 0)::int AS bp
       FROM company_executives ce JOIN executive_roles er ON er.id = ce.role_id
      WHERE ce.company_id = $1 AND er.bonus_kind = $2`,
    [companyId, kind],
  );
  return rows[0].bp;
}
