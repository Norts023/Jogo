import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { debitMoney, executiveBonusBp, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import { researchState, ProjetoPesquisa } from './research.math';
import { reducedDuration } from '../executives/executives.math';

interface ProjectRow extends ProjetoPesquisa {
  id: number;
  name: string;
  description: string;
  duration_seconds: number;
  quality_grant: number;
}

@Injectable()
export class ResearchService {
  constructor(private readonly db: Db) {}

  /** Catálogo com a situação de cada projeto para a empresa. Liquida antes de responder. */
  async overview(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const s = await this.loadState(client, companyId);
      return {
        labLevel: s.labLevel,
        money: s.money,
        maxQuality: s.maxQuality,
        active: s.active,
        projects: s.projects.map((p) => {
          const state = researchState(p, s.completed, s.active?.slug ?? null, s.labLevel, s.money);
          return {
            slug: p.slug,
            name: p.name,
            description: p.description,
            requires: p.requiresSlug,
            labLevelMin: p.labLevelMin,
            costCents: p.costCents,
            durationSeconds: p.duration_seconds,
            qualityGrant: p.quality_grant,
            status: state.status,
            reason: state.reason,
          };
        }),
      };
    });
  }

  /** Inicia um projeto. Uma pesquisa por vez por empresa; o custo sai do caixa pelo ledger. */
  async start(userId: string, companyId: string, projectSlug: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const s = await this.loadState(client, companyId);
      const project = s.projects.find((p) => p.slug === projectSlug);
      if (!project) throw new NotFoundException('Projeto de pesquisa não encontrado');

      const state = researchState(project, s.completed, s.active?.slug ?? null, s.labLevel, s.money);
      if (state.status === 'concluido') throw new ConflictException('Projeto já concluído');
      if (state.status === 'ativo') throw new ConflictException('Projeto já em andamento');
      if (state.reason) throw new UnprocessableEntityException(state.reason);

      await debitMoney(client, companyId, project.costCents, 'pesquisa', { projeto: project.slug });
      const seconds = reducedDuration(project.duration_seconds, await executiveBonusBp(client, companyId, 'pesquisa'));
      const { rows } = await client.query<{ ends_at: Date }>(
        `INSERT INTO company_research (company_id, project_id, status, starts_at, ends_at)
         VALUES ($1, $2, 'ativo', now(), now() + make_interval(secs => $3))
         RETURNING ends_at`,
        [companyId, project.id, seconds],
      );
      return { slug: project.slug, endsAt: rows[0].ends_at.toISOString() };
    });
  }

  private async loadState(client: PoolClient, companyId: string) {
    const projects = (
      await client.query<{
        id: number;
        slug: string;
        name: string;
        description: string;
        requires_slug: string | null;
        lab_level_min: number;
        cost_cents: number;
        duration_seconds: number;
        quality_grant: number;
      }>(
        `SELECT p.id, p.slug, p.name, p.description, rq.slug AS requires_slug, p.lab_level_min,
                p.cost_cents, p.duration_seconds, p.quality_grant
           FROM research_projects p LEFT JOIN research_projects rq ON rq.id = p.requires_id
          ORDER BY p.id`,
      )
    ).rows.map((r): ProjectRow => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      requiresSlug: r.requires_slug,
      labLevelMin: r.lab_level_min,
      costCents: Number(r.cost_cents),
      duration_seconds: r.duration_seconds,
      quality_grant: r.quality_grant,
    }));

    const done = await client.query<{ slug: string; quality_grant: number }>(
      `SELECT p.slug, p.quality_grant FROM company_research cr JOIN research_projects p ON p.id = cr.project_id
        WHERE cr.company_id = $1 AND cr.status = 'concluido'`,
      [companyId],
    );
    const active = await client.query<{ slug: string; ends_at: Date }>(
      `SELECT p.slug, cr.ends_at FROM company_research cr JOIN research_projects p ON p.id = cr.project_id
        WHERE cr.company_id = $1 AND cr.status = 'ativo'`,
      [companyId],
    );
    const lab = await client.query<{ level: number }>(
      `SELECT COALESCE(MAX(b.level), 0)::int AS level FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
        WHERE b.company_id = $1 AND bt.slug = 'laboratorio' AND b.status = 'pronto'`,
      [companyId],
    );
    const money = await client.query<{ money_cents: number }>('SELECT money_cents FROM companies WHERE id = $1', [companyId]);

    return {
      projects,
      completed: new Set(done.rows.map((r) => r.slug)),
      maxQuality: done.rows.reduce((m, r) => Math.max(m, r.quality_grant), 0),
      active: active.rows[0] ? { slug: active.rows[0].slug, endsAt: active.rows[0].ends_at.toISOString() } : null,
      labLevel: lab.rows[0].level,
      money: Number(money.rows[0].money_cents),
    };
  }
}

