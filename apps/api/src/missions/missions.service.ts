import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { creditMoney, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import { missionStatus } from './missions.math';

interface MissionRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  goal_kind: 'construir' | 'producao' | 'varejo' | 'pesquisa' | 'caixa';
  goal_param: string;
  goal_target: number;
  reward_cents: number;
  accepted_at: Date | null;
  claimed_at: Date | null;
}

@Injectable()
export class MissionsService {
  constructor(private readonly db: Db) {}

  /** Catálogo com a situação e o progresso de cada missão para a empresa. Liquida antes de responder. */
  async overview(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const missions = await this.loadMissions(client, companyId);
      const out = [];
      for (const m of missions) {
        const progress = m.accepted_at ? await this.progress(client, companyId, m, m.accepted_at) : 0;
        out.push({
          slug: m.slug,
          name: m.name,
          description: m.description,
          rewardCents: Number(m.reward_cents),
          target: Number(m.goal_target),
          progress: Math.min(progress, Number(m.goal_target)),
          status: missionStatus(m.accepted_at !== null, m.claimed_at !== null, progress, Number(m.goal_target)),
        });
      }
      return out;
    });
  }

  async accept(userId: string, companyId: string, slug: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const m = await this.missionBySlug(client, slug);
      const { rows } = await client.query('SELECT 1 FROM company_missions WHERE company_id = $1 AND mission_id = $2', [companyId, m.id]);
      if (rows[0]) throw new ConflictException('Missão já aceita');
      await client.query('INSERT INTO company_missions (company_id, mission_id) VALUES ($1, $2)', [companyId, m.id]);
      return { slug, status: 'aceita' };
    });
  }

  /** Resgata a recompensa de uma missão concluída. Só uma vez; o pagamento entra no caixa pelo ledger. */
  async claim(userId: string, companyId: string, slug: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const m = await this.missionBySlug(client, slug);
      const { rows } = await client.query<{ accepted_at: Date; claimed_at: Date | null }>(
        'SELECT accepted_at, claimed_at FROM company_missions WHERE company_id = $1 AND mission_id = $2 FOR UPDATE',
        [companyId, m.id],
      );
      if (!rows[0]) throw new UnprocessableEntityException('Aceite a missão antes de resgatar');
      if (rows[0].claimed_at) throw new ConflictException('Recompensa já recebida');
      const row = { ...m, accepted_at: rows[0].accepted_at, claimed_at: null } as MissionRow;
      const progress = await this.progress(client, companyId, row, rows[0].accepted_at);
      if (progress < Number(m.goal_target)) throw new UnprocessableEntityException('Meta ainda não atingida');

      await creditMoney(client, companyId, Number(m.reward_cents), 'recompensa_missao', { missao: slug });
      await client.query('UPDATE company_missions SET claimed_at = now() WHERE company_id = $1 AND mission_id = $2', [companyId, m.id]);
      return { slug, rewardCents: Number(m.reward_cents) };
    });
  }

  // ---------- internos ----------

  private async loadMissions(client: PoolClient, companyId: string): Promise<MissionRow[]> {
    const { rows } = await client.query<MissionRow>(
      `SELECT m.id, m.slug, m.name, m.description, m.goal_kind, m.goal_param, m.goal_target, m.reward_cents,
              cm.accepted_at, cm.claimed_at
         FROM missions m LEFT JOIN company_missions cm ON cm.mission_id = m.id AND cm.company_id = $1
        ORDER BY m.id`,
      [companyId],
    );
    return rows;
  }

  private async missionBySlug(client: PoolClient, slug: string): Promise<MissionRow> {
    const { rows } = await client.query<MissionRow>(
      `SELECT id, slug, name, description, goal_kind, goal_param, goal_target, reward_cents,
              NULL::timestamptz AS accepted_at, NULL::timestamptz AS claimed_at
         FROM missions WHERE slug = $1`,
      [slug],
    );
    if (!rows[0]) throw new NotFoundException('Missão não encontrada');
    return rows[0];
  }

  /**
   * Progresso derivado das tabelas, contando só o que aconteceu depois de aceitar a missão.
   * Nada é gravado aqui: a fonte da verdade continua sendo prédios, produção, varejo, pesquisa e caixa.
   */
  private async progress(client: PoolClient, companyId: string, m: MissionRow, since: Date): Promise<number> {
    const target = Number(m.goal_target);
    switch (m.goal_kind) {
      case 'construir': {
        const { rows } = await client.query<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
            WHERE b.company_id = $1 AND bt.slug = $2 AND b.status = 'pronto' AND b.created_at >= $3`,
          [companyId, m.goal_param, since],
        );
        return rows[0].n;
      }
      case 'producao': {
        const { rows } = await client.query<{ q: number }>(
          `SELECT COALESCE(SUM(pj.quantity), 0)::bigint AS q FROM production_jobs pj JOIN resources r ON r.id = pj.resource_id
            WHERE pj.company_id = $1 AND r.slug = $2 AND pj.status = 'concluido' AND pj.ends_at >= $3`,
          [companyId, m.goal_param, since],
        );
        return Number(rows[0].q);
      }
      case 'varejo': {
        const { rows } = await client.query<{ q: number }>(
          `SELECT COALESCE(SUM(-mv.delta), 0)::bigint AS q FROM retail_shelf_movements mv
             JOIN retail_listings l ON l.id = mv.listing_id JOIN resources r ON r.id = l.resource_id
            WHERE l.company_id = $1 AND r.slug = $2 AND mv.reason = 'venda' AND mv.created_at >= $3`,
          [companyId, m.goal_param, since],
        );
        return Number(rows[0].q);
      }
      case 'pesquisa': {
        const { rows } = await client.query<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM company_research cr JOIN research_projects p ON p.id = cr.project_id
            WHERE cr.company_id = $1 AND p.slug = $2 AND cr.status = 'concluido' AND cr.ends_at >= $3`,
          [companyId, m.goal_param, since],
        );
        return rows[0].n;
      }
      case 'caixa': {
        const { rows } = await client.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [companyId]);
        return Math.min(Number(rows[0].m), target);
      }
    }
  }
}
