import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { loadBalance } from '../config/balance';
import { companyMaxQuality, debitMaterials, debitMoney, executiveBonusBp, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import { ProducaoBloqueadaError, quoteProduction, ProducaoCalc } from './production.math';

export interface Contexto {
  buildingId: string;
  level: number;
  abundancePct: number;
  hasAbundance: boolean;
  salaryPerHourCents: number;
  resource: { id: number; slug: string; name: string; rate: number };
  inputs: { slug: string; name: string; qtyPerUnit: number; unitPriceCents: number }[];
}

@Injectable()
export class ProductionService {
  constructor(private readonly db: Db) {}

  /** Catálogo: cada recurso com o prédio que produz, taxa, preço de referência e receita. */
  async catalog() {
    const res = await this.db.query<{
      id: number;
      slug: string;
      name: string;
      category: string;
      units_per_hour_per_level: number;
      reference_price_cents: number;
      producer_type_id: number | null;
      producer_slug: string | null;
      producer_name: string | null;
    }>(
      `SELECT r.id, r.slug, r.name, r.category, r.units_per_hour_per_level, r.reference_price_cents,
              bt.id AS producer_type_id, bt.slug AS producer_slug, bt.name AS producer_name
         FROM resources r LEFT JOIN building_types bt ON bt.id = r.building_type_id
        ORDER BY r.id`,
    );
    const rec = await this.db.query<{ resource_id: number; slug: string; name: string; qty_per_unit: number; reference_price_cents: number }>(
      `SELECT ri.resource_id, i.slug, i.name, ri.qty_per_unit, i.reference_price_cents
         FROM recipe_inputs ri JOIN resources i ON i.id = ri.input_resource_id`,
    );
    return res.rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      category: r.category,
      producer: r.producer_type_id ? { typeId: r.producer_type_id, slug: r.producer_slug, name: r.producer_name } : null,
      unitsPerHourPerLevel: r.units_per_hour_per_level,
      referencePrice: r.reference_price_cents,
      inputs: rec.rows
        .filter((x) => x.resource_id === r.id)
        .map((x) => ({ slug: x.slug, name: x.name, qtyPerUnit: x.qty_per_unit, referencePrice: x.reference_price_cents })),
    }));
  }

  async quote(userId: string, companyId: string, buildingId: string, resourceSlug: string, quantity: number, quality: number) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const ctx = await this.loadContext(client, companyId, buildingId, resourceSlug);
      const calc = this.toCalc(ctx, quantity, quality, await companyMaxQuality(client, companyId), await executiveBonusBp(client, companyId, 'producao'));
      const q = this.quoteOrThrow(calc);
      const { rows } = await client.query<{ slug: string; quantity: number }>(
        `SELECT r.slug, COALESCE(i.quantity, 0) AS quantity
           FROM resources r LEFT JOIN inventory i ON i.resource_id = r.id AND i.company_id = $1 AND i.quality = 0
          WHERE r.slug = ANY($2)`,
        [companyId, ctx.inputs.map((x) => x.slug)],
      );
      const have = new Map(rows.map((r) => [r.slug, Number(r.quantity)]));
      const money = (await client.query<{ money_cents: number }>('SELECT money_cents FROM companies WHERE id = $1', [companyId])).rows[0].money_cents;
      const shortages = q.inputs.filter((i) => (have.get(i.slug) ?? 0) < i.need).map((i) => ({ slug: i.slug, missing: i.need - (have.get(i.slug) ?? 0) }));
      return {
        resource: { slug: ctx.resource.slug, name: ctx.resource.name },
        quantity,
        quality,
        hours: q.hours,
        seconds: q.seconds,
        salaryCents: q.salaryCents,
        inputCostCents: q.inputCostCents,
        qualityCents: q.qualityCents,
        totalCents: q.totalCents,
        inputs: q.inputs.map((i) => ({ ...i, have: have.get(i.slug) ?? 0 })),
        shortages,
        money,
        canStart: shortages.length === 0 && money >= q.totalCents,
      };
    });
  }

  async start(userId: string, companyId: string, buildingId: string, resourceSlug: string, quantity: number, quality: number) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const ctx = await this.loadContext(client, companyId, buildingId, resourceSlug);
      const q = this.quoteOrThrow(
        this.toCalc(ctx, quantity, quality, await companyMaxQuality(client, companyId), await executiveBonusBp(client, companyId, 'producao')),
      );

      // Reserva insumos (falha listando o que falta) e debita salários + custo de insumos.
      await debitMaterials(
        client,
        companyId,
        Object.fromEntries(q.inputs.map((i) => [i.slug, i.need])),
        'producao',
        buildingId,
      );
      if (q.totalCents > 0) await debitMoney(client, companyId, q.totalCents, 'producao', { buildingId, resource: resourceSlug, quantity });

      const { rows } = await client.query<{ id: string; ends_at: Date }>(
        `INSERT INTO production_jobs (company_id, building_id, resource_id, quality, quantity, salary_cents, input_cost_cents, inputs, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now() + make_interval(secs => $9))
         RETURNING id, ends_at`,
        [
          companyId,
          buildingId,
          ctx.resource.id,
          quality,
          quantity,
          q.salaryCents,
          q.inputCostCents,
          JSON.stringify(q.inputs),
          q.seconds,
        ],
      );
      return {
        id: rows[0].id,
        resourceSlug,
        quantity,
        quality,
        endsAt: rows[0].ends_at.toISOString(),
        salaryCents: q.salaryCents,
        inputCostCents: q.inputCostCents,
      };
    });
  }

  // ---------- internos ----------

  private async loadContext(client: PoolClient, companyId: string, buildingId: string, resourceSlug: string): Promise<Contexto> {
    const b = await client.query<{
      status: string;
      level: number;
      abundance: number;
      has_abundance: boolean;
      salary_per_hour_cents: number;
      type_id: number;
    }>(
      `SELECT b.status, b.level, b.abundance, bt.has_abundance, bt.salary_per_hour_cents, bt.id AS type_id
         FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
        WHERE b.id = $1 AND b.company_id = $2`,
      [buildingId, companyId],
    );
    const bld = b.rows[0];
    if (!bld) throw new NotFoundException('Prédio não encontrado');
    if (bld.status !== 'pronto') throw new ConflictException('O prédio ainda está em construção');

    const busy = await client.query(
      `SELECT 1 FROM construction_jobs WHERE building_id = $1 AND status = 'ativo'
       UNION ALL
       SELECT 1 FROM production_jobs WHERE building_id = $1 AND status = 'ativo'`,
      [buildingId],
    );
    if (busy.rowCount) throw new ConflictException('O prédio está ocupado com uma obra ou produção');

    const r = await client.query<{ id: number; slug: string; name: string; building_type_id: number | null; units_per_hour_per_level: number }>(
      'SELECT id, slug, name, building_type_id, units_per_hour_per_level FROM resources WHERE slug = $1',
      [resourceSlug],
    );
    const res = r.rows[0];
    if (!res) throw new NotFoundException('Recurso não encontrado');
    if (res.building_type_id !== bld.type_id) {
      throw new UnprocessableEntityException('Este prédio não produz este recurso');
    }

    const inputs = await client.query<{ slug: string; name: string; qty_per_unit: number; reference_price_cents: number }>(
      `SELECT i.slug, i.name, ri.qty_per_unit, i.reference_price_cents
         FROM recipe_inputs ri JOIN resources i ON i.id = ri.input_resource_id
        WHERE ri.resource_id = $1 ORDER BY i.id`,
      [res.id],
    );

    return {
      buildingId,
      level: bld.level,
      abundancePct: Number(bld.abundance),
      hasAbundance: bld.has_abundance,
      salaryPerHourCents: bld.salary_per_hour_cents,
      resource: { id: res.id, slug: res.slug, name: res.name, rate: Number(res.units_per_hour_per_level) },
      inputs: inputs.rows.map((i) => ({
        slug: i.slug,
        name: i.name,
        qtyPerUnit: Number(i.qty_per_unit),
        unitPriceCents: i.reference_price_cents,
      })),
    };
  }

  private toCalc(ctx: Contexto, quantity: number, quality: number, maxQuality: number, productionBonusBp: number): ProducaoCalc {
    const b = loadBalance().producao;
    return {
      quantity,
      ratePerHourPerLevel: ctx.resource.rate,
      level: ctx.level,
      hasAbundance: ctx.hasAbundance,
      abundancePct: ctx.abundancePct,
      salaryPerHourCents: ctx.salaryPerHourCents,
      inputs: ctx.inputs.map((i) => ({ slug: i.slug, qtyPerUnit: i.qtyPerUnit, unitPriceCents: i.unitPriceCents })),
      quality,
      maxQuality,
      custoInsumosEmCaixa: b.custoInsumosEmCaixa,
      qualityCostBpPerLevel: loadBalance().pesquisa.custoAdicionalPorNivelBp,
      productionBonusBp,
    };
  }

  private quoteOrThrow(calc: ProducaoCalc) {
    if (calc.quantity > loadBalance().producao.loteMaximo) {
      throw new UnprocessableEntityException(`Lote máximo é ${loadBalance().producao.loteMaximo} unidades`);
    }
    try {
      return quoteProduction(calc);
    } catch (err) {
      if (err instanceof ProducaoBloqueadaError) throw new UnprocessableEntityException(err.message);
      throw err;
    }
  }
}
