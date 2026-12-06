import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { debitMoney, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';

@Injectable()
export class ExecutivesService {
  constructor(private readonly db: Db) {}

  /** Cargos com situação da empresa e o overhead corrente. Liquida antes de responder. */
  async overview(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);

      const roles = await client.query<{
        slug: string;
        name: string;
        description: string;
        bonus_kind: string;
        bonus_bp: number;
        hire_cost_cents: number;
        salary_per_hour_cents: number;
        hired_at: Date | null;
      }>(
        `SELECT er.slug, er.name, er.description, er.bonus_kind, er.bonus_bp, er.hire_cost_cents,
                er.salary_per_hour_cents, ce.hired_at
           FROM executive_roles er
           LEFT JOIN company_executives ce ON ce.role_id = er.id AND ce.company_id = $1
          ORDER BY er.id`,
        [companyId],
      );
      const perHour = await client.query<{ buildings: number; buildings_rate: number; executives_rate: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
             WHERE b.company_id = $1 AND b.status = 'pronto' AND b.ready_at IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.building_type_id = bt.id)) AS buildings,
           (SELECT COALESCE(SUM(bt.salary_per_hour_cents), 0)::bigint FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
             WHERE b.company_id = $1 AND b.status = 'pronto' AND b.ready_at IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.building_type_id = bt.id)) AS buildings_rate,
           (SELECT COALESCE(SUM(er.salary_per_hour_cents), 0)::bigint FROM company_executives ce
              JOIN executive_roles er ON er.id = ce.role_id WHERE ce.company_id = $1) AS executives_rate`,
        [companyId],
      );
      const co = await client.query<{ money: number; arrears: number }>(
        'SELECT money_cents AS money, overhead_arrears_cents AS arrears FROM companies WHERE id = $1',
        [companyId],
      );
      const p = perHour.rows[0];
      return {
        money: Number(co.rows[0].money),
        overhead: {
          perHourCents: Number(p.buildings_rate) + Number(p.executives_rate),
          buildingsCharged: Number(p.buildings),
          arrearsCents: Number(co.rows[0].arrears),
        },
        roles: roles.rows.map((r) => ({
          slug: r.slug,
          name: r.name,
          description: r.description,
          bonusKind: r.bonus_kind,
          bonusPct: r.bonus_bp / 100,
          hireCostCents: Number(r.hire_cost_cents),
          salaryPerHourCents: Number(r.salary_per_hour_cents),
          hired: r.hired_at !== null,
          hiredAt: r.hired_at ? r.hired_at.toISOString() : null,
        })),
      };
    });
  }

  /** Contrata um cargo (um por empresa). Custo de contratação sai do caixa; salário começa agora. */
  async hire(userId: string, companyId: string, roleSlug: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const role = await this.role(client, roleSlug);
      const { rows } = await client.query('SELECT 1 FROM company_executives WHERE company_id = $1 AND role_id = $2', [companyId, role.id]);
      if (rows[0]) throw new ConflictException('Cargo já ocupado');

      await debitMoney(client, companyId, role.hire_cost_cents, 'contratacao_executivo', { cargo: roleSlug });
      await client.query('INSERT INTO company_executives (company_id, role_id) VALUES ($1, $2)', [companyId, role.id]);
      return { slug: roleSlug, hiredCostCents: role.hire_cost_cents };
    });
  }

  /** Demite. O salário até agora já foi cobrado pela liquidação; sem reembolso do custo de contratação. */
  async dismiss(userId: string, companyId: string, roleSlug: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const role = await this.role(client, roleSlug);
      const del = await client.query('DELETE FROM company_executives WHERE company_id = $1 AND role_id = $2', [companyId, role.id]);
      if (!del.rowCount) throw new NotFoundException('Cargo não ocupado');
      return { slug: roleSlug, dismissed: true };
    });
  }

  private async role(client: PoolClient, slug: string) {
    const { rows } = await client.query<{ id: number; hire_cost_cents: number }>(
      'SELECT id, hire_cost_cents FROM executive_roles WHERE slug = $1',
      [slug],
    );
    if (!rows[0]) throw new NotFoundException('Cargo não encontrado');
    return rows[0];
  }
}
