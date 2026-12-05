import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { loadBalance } from '../config/balance';
import { creditMaterials, creditMoney, debitMaterials, debitMoney, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import {
  buildCost,
  demolitionRefund,
  maxLandSlots,
  nextLandSlotPrice,
  upgradeCost,
  CustoObra,
} from './construction.math';

export interface BuildingTypeView {
  id: number;
  slug: string;
  name: string;
  category: string;
  description: string;
  buildCost: { money: number; tijolos: number; tabuas: number; concreto: number; seconds: number };
  salaryPerHour: number;
}

interface BuildingTypeRow {
  id: number;
  slug: string;
  name: string;
  category: string;
  description: string;
  base_cost_cents: number;
  cost_tijolos: number;
  cost_tabuas: number;
  cost_concreto: number;
  build_seconds: number;
  salary_per_hour_cents: number;
}

function toTypeView(r: BuildingTypeRow): BuildingTypeView {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    category: r.category,
    description: r.description,
    buildCost: {
      money: r.base_cost_cents,
      tijolos: r.cost_tijolos,
      tabuas: r.cost_tabuas,
      concreto: r.cost_concreto,
      seconds: r.build_seconds,
    },
    salaryPerHour: r.salary_per_hour_cents,
  };
}

function materialsNeeds(c: CustoObra): Record<string, number> {
  return { tijolos: c.materials.tijolos, tabuas: c.materials.tabuas, concreto: c.materials.concreto };
}

@Injectable()
export class ConstructionService {
  constructor(private readonly db: Db) {}

  // ---------- Catálogo ----------

  async listBuildingTypes(): Promise<BuildingTypeView[]> {
    const { rows } = await this.db.query<BuildingTypeRow>('SELECT * FROM building_types ORDER BY category, id');
    return rows.map(toTypeView);
  }

  // ---------- Inicialização (chamada na criação da empresa, mesma transação) ----------

  async initializeCompanyAssets(client: PoolClient, companyId: string): Promise<void> {
    const b = loadBalance();
    await client.query(
      'INSERT INTO land_slots (company_id, slot_number) SELECT $1, n FROM generate_series(1, $2) AS n',
      [companyId, b.terrenos.slotsIniciais],
    );
    await creditMaterials(client, companyId, { ...b.kitInicial }, 'kit_inicial', companyId);
  }

  // ---------- Mapa da empresa ----------

  async getMap(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      const company = await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const b = loadBalance();

      const slots = await client.query<SlotRow>(
        `SELECT ls.id, ls.slot_number,
                b.id AS building_id, b.level, b.status, b.invested_cents, b.abundance,
                bt.id AS type_id, bt.slug, bt.name AS type_name, bt.category, bt.salary_per_hour_cents,
                bt.has_abundance,
                j.kind, j.to_level, j.starts_at, j.ends_at,
                pj.quantity AS prod_quantity, pj.ends_at AS prod_ends_at,
                pr.slug AS prod_slug, pr.name AS prod_name
           FROM land_slots ls
           LEFT JOIN buildings b ON b.land_slot_id = ls.id
           LEFT JOIN building_types bt ON bt.id = b.building_type_id
           LEFT JOIN construction_jobs j ON j.building_id = b.id AND j.status = 'ativo'
           LEFT JOIN production_jobs pj ON pj.building_id = b.id AND pj.status = 'ativo'
           LEFT JOIN resources pr ON pr.id = pj.resource_id
          WHERE ls.company_id = $1
          ORDER BY ls.slot_number`,
        [companyId],
      );
      const inv = await client.query<{ slug: string; name: string; quantity: number }>(
        `SELECT r.slug, r.name, i.quantity FROM inventory i JOIN resources r ON r.id = i.resource_id
          WHERE i.company_id = $1 AND i.quality = 0 ORDER BY r.id`,
        [companyId],
      );
      const count = slots.rows.length;
      const max = maxLandSlots(b.terrenos, company.companyLevel);

      return {
        company: { id: company.id, money: company.money, companyLevel: company.companyLevel },
        inventory: inv.rows.map((r) => ({ slug: r.slug, name: r.name, quantity: r.quantity })),
        landPurchase: {
          owned: count,
          max,
          nextPrice: count < max ? nextLandSlotPrice(b.terrenos, count) : null,
        },
        slots: slots.rows.map((s) => ({
          id: s.id,
          slotNumber: s.slot_number,
          building: s.building_id
            ? {
                id: s.building_id,
                level: s.level,
                status: s.status,
                investedCents: s.invested_cents,
                salaryPerHour: s.salary_per_hour_cents,
                abundance: s.has_abundance ? s.abundance : null,
                type: { id: s.type_id, slug: s.slug, name: s.type_name, category: s.category },
                production: s.prod_slug
                  ? {
                      resourceSlug: s.prod_slug,
                      resourceName: s.prod_name,
                      quantity: s.prod_quantity,
                      endsAt: s.prod_ends_at!.toISOString(),
                    }
                  : null,
                job: s.kind
                  ? { kind: s.kind, toLevel: s.to_level, startsAt: s.starts_at.toISOString(), endsAt: s.ends_at.toISOString() }
                  : null,
              }
            : null,
        })),
      };
    });
  }

  // ---------- Terrenos ----------

  async buyLandSlot(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      const company = await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const b = loadBalance();
      const owned = Number(
        (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM land_slots WHERE company_id = $1', [companyId])).rows[0].n,
      );
      if (owned >= maxLandSlots(b.terrenos, company.companyLevel)) {
        throw new UnprocessableEntityException('Suba de nível da empresa para liberar mais terrenos');
      }
      const price = nextLandSlotPrice(b.terrenos, owned);
      await debitMoney(client, companyId, price, 'compra_terreno', { slotNumber: owned + 1 });
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO land_slots (company_id, slot_number) VALUES ($1, $2) RETURNING id',
        [companyId, owned + 1],
      );
      return { id: rows[0].id, slotNumber: owned + 1, pricePaid: price };
    });
  }

  // ---------- Construção ----------

  async startBuild(userId: string, companyId: string, landSlotId: string, buildingTypeId: number) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);

      const slot = await client.query<{ id: string }>(
        'SELECT id FROM land_slots WHERE id = $1 AND company_id = $2',
        [landSlotId, companyId],
      );
      if (!slot.rows[0]) throw new NotFoundException('Terreno não encontrado');
      const occupied = await client.query('SELECT 1 FROM buildings WHERE land_slot_id = $1', [landSlotId]);
      if (occupied.rowCount) throw new ConflictException('Este terreno já está ocupado');

      const type = await this.getType(client, buildingTypeId);
      const cost = buildCost(type);

      await debitMaterials(client, companyId, materialsNeeds(cost), 'construcao', landSlotId);
      await debitMoney(client, companyId, cost.moneyCents, 'construcao', { buildingTypeId, landSlotId });

      const building = await client.query<{ id: string }>(
        `INSERT INTO buildings (company_id, land_slot_id, building_type_id, level, status, invested_cents)
         VALUES ($1, $2, $3, 0, 'construindo', $4) RETURNING id`,
        [companyId, landSlotId, buildingTypeId, cost.moneyCents],
      );
      const buildingId = building.rows[0].id;
      const job = await this.insertJob(client, companyId, buildingId, 'construcao', 0, 1, cost.seconds);
      return { buildingId, job };
    });
  }

  async upgrade(userId: string, companyId: string, buildingId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const b = loadBalance();

      const bld = await this.getBuildingForUpdate(client, companyId, buildingId);
      if (bld.status !== 'pronto') throw new ConflictException('O prédio ainda está em construção');
      if (await this.hasActiveJob(client, buildingId)) throw new ConflictException('Já existe uma obra em andamento neste prédio');
      if (await this.hasActiveProduction(client, buildingId)) throw new ConflictException('Aguarde a produção terminar antes de melhorar o prédio');
      if (bld.level >= b.construcao.maxNivelPredio) throw new UnprocessableEntityException('Nível máximo do prédio atingido');

      const cost = upgradeCost(bld.type, bld.level, b.construcao.multiplicadorUpgradePorNivel);
      await debitMaterials(client, companyId, materialsNeeds(cost), 'upgrade', buildingId);
      await debitMoney(client, companyId, cost.moneyCents, 'upgrade', { buildingId, toLevel: bld.level + 1 });
      await client.query('UPDATE buildings SET invested_cents = invested_cents + $2, updated_at = now() WHERE id = $1', [
        buildingId,
        cost.moneyCents,
      ]);
      const job = await this.insertJob(client, companyId, buildingId, 'upgrade', bld.level, bld.level + 1, cost.seconds);
      return { buildingId, job };
    });
  }

  async demolish(userId: string, companyId: string, buildingId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const b = loadBalance();

      const bld = await this.getBuildingForUpdate(client, companyId, buildingId);
      if (await this.hasActiveJob(client, buildingId)) throw new ConflictException('Aguarde a obra terminar para demolir');
      if (await this.hasActiveProduction(client, buildingId)) throw new ConflictException('Aguarde a produção terminar para demolir');
      const { rows: stock } = await client.query('SELECT 1 FROM retail_listings WHERE building_id = $1 AND shelf_quantity > 0 LIMIT 1', [buildingId]);
      if (stock[0]) throw new ConflictException('Retire o estoque da prateleira antes de demolir a loja');

      const refund = demolitionRefund(bld.invested, b.construcao.percentualReembolsoDemolicao);
      await client.query('DELETE FROM buildings WHERE id = $1', [buildingId]);
      if (refund > 0) await creditMoney(client, companyId, refund, 'demolicao_reembolso', { buildingId });
      return { buildingId, refund };
    });
  }

  // ---------- Internos ----------

  private async insertJob(
    client: PoolClient,
    companyId: string,
    buildingId: string,
    kind: 'construcao' | 'upgrade',
    fromLevel: number,
    toLevel: number,
    seconds: number,
  ) {
    const { rows } = await client.query<{ starts_at: Date; ends_at: Date }>(
      `INSERT INTO construction_jobs (company_id, building_id, kind, from_level, to_level, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, now(), now() + make_interval(secs => $6))
       RETURNING starts_at, ends_at`,
      [companyId, buildingId, kind, fromLevel, toLevel, seconds],
    );
    return { kind, toLevel, startsAt: rows[0].starts_at.toISOString(), endsAt: rows[0].ends_at.toISOString() };
  }

  private async hasActiveJob(client: PoolClient, buildingId: string): Promise<boolean> {
    const { rowCount } = await client.query(
      "SELECT 1 FROM construction_jobs WHERE building_id = $1 AND status = 'ativo'",
      [buildingId],
    );
    return (rowCount ?? 0) > 0;
  }

  private async hasActiveProduction(client: PoolClient, buildingId: string): Promise<boolean> {
    const { rowCount } = await client.query(
      "SELECT 1 FROM production_jobs WHERE building_id = $1 AND status = 'ativo'",
      [buildingId],
    );
    return (rowCount ?? 0) > 0;
  }

  private async getBuildingForUpdate(client: PoolClient, companyId: string, buildingId: string) {
    const { rows } = await client.query<BuildingJoinRow>(
      `SELECT b.status, b.level, b.invested_cents,
              bt.base_cost_cents, bt.cost_tijolos, bt.cost_tabuas, bt.cost_concreto, bt.build_seconds
         FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
        WHERE b.id = $1 AND b.company_id = $2
        FOR UPDATE OF b`,
      [buildingId, companyId],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException('Prédio não encontrado');
    return {
      status: r.status,
      level: r.level,
      invested: r.invested_cents,
      type: {
        base_cost_cents: r.base_cost_cents,
        cost_tijolos: r.cost_tijolos,
        cost_tabuas: r.cost_tabuas,
        cost_concreto: r.cost_concreto,
        build_seconds: r.build_seconds,
      },
    };
  }

  private async getType(client: PoolClient, id: number): Promise<BuildingTypeRow> {
    const { rows } = await client.query<BuildingTypeRow>('SELECT * FROM building_types WHERE id = $1', [id]);
    if (!rows[0]) throw new NotFoundException('Tipo de prédio não encontrado');
    return rows[0];
  }
}

interface SlotRow {
  id: string;
  slot_number: number;
  building_id: string | null;
  level: number;
  status: string;
  invested_cents: number;
  abundance: number;
  has_abundance: boolean;
  prod_quantity: number | null;
  prod_ends_at: Date | null;
  prod_slug: string | null;
  prod_name: string | null;
  type_id: number | null;
  slug: string | null;
  type_name: string | null;
  category: string | null;
  salary_per_hour_cents: number;
  kind: 'construcao' | 'upgrade' | null;
  to_level: number | null;
  starts_at: Date;
  ends_at: Date;
}

interface BuildingJoinRow {
  status: string;
  level: number;
  invested_cents: number;
  base_cost_cents: number;
  cost_tijolos: number;
  cost_tabuas: number;
  cost_concreto: number;
  build_seconds: number;
}
