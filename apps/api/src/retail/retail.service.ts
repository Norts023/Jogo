import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { loadBalance } from '../config/balance';
import { creditMaterials, debitMaterials, executiveBonusBp, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import { priceBounds } from '../market/market.math';
import { buildRetailParams, potentialPerHour } from './retail.math';

interface DemandRow {
  resource_id: number;
  slug: string;
  name: string;
  reference_price_cents: number;
  units_per_day_per_level: number;
}

@Injectable()
export class RetailService {
  constructor(private readonly db: Db) {}

  // ---------- leitura ----------

  /** Demanda do varejo no reino: o que as lojas conseguem vender e a faixa de preço aceita. */
  async demand(realmSlug: string) {
    const { rows: realm } = await this.db.query<{ id: number }>('SELECT id FROM realms WHERE slug = $1', [realmSlug]);
    if (!realm[0]) throw new NotFoundException('Reino não encontrado');
    const cfg = loadBalance().varejo;
    const { rows } = await this.db.query<DemandRow>(
      `SELECT r.id AS resource_id, r.slug, r.name, r.reference_price_cents, rd.units_per_day_per_level
         FROM retail_demand rd JOIN resources r ON r.id = rd.resource_id
        WHERE rd.realm_id = $1 ORDER BY r.id`,
      [realm[0].id],
    );
    return rows.map((r) => {
      const bounds = priceBounds(r.reference_price_cents, cfg.precoMinimoPercentual, cfg.precoMaximoPercentual);
      return {
        resourceSlug: r.slug,
        name: r.name,
        referencePrice: r.reference_price_cents,
        unitsPerDayPerLevel: Number(r.units_per_day_per_level),
        minPrice: bounds.min,
        maxPrice: bounds.max,
      };
    });
  }

  /** Lojas da empresa com prateleira, preço, saturação e potencial de venda por dia. Liquida antes de responder. */
  async stores(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const cfg = loadBalance().varejo;
      const bonusBp = await executiveBonusBp(client, companyId, 'varejo');

      const { rows: stores } = await client.query<{ id: string; level: number; status: string }>(
        `SELECT b.id, b.level, b.status
           FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
          WHERE b.company_id = $1 AND bt.slug = 'loja' ORDER BY b.created_at, b.id`,
        [companyId],
      );
      const { rows: listings } = await client.query<{
        id: string;
        building_id: string;
        resource_slug: string;
        resource_name: string;
        reference_price_cents: number;
        units_per_day_per_level: number;
        level: number;
        price_cents: number;
        shelf_quantity: number;
        saturation: number;
        sold_total: number;
        revenue_total_cents: number;
      }>(
        `SELECT l.id, l.building_id, r.slug AS resource_slug, r.name AS resource_name, r.reference_price_cents,
                rd.units_per_day_per_level, b.level, l.price_cents, l.shelf_quantity, l.saturation,
                l.sold_total, l.revenue_total_cents
           FROM retail_listings l
           JOIN companies c ON c.id = l.company_id
           JOIN buildings b ON b.id = l.building_id
           JOIN resources r ON r.id = l.resource_id
           JOIN retail_demand rd ON rd.resource_id = l.resource_id AND rd.realm_id = c.realm_id
          WHERE l.company_id = $1 ORDER BY r.id`,
        [companyId],
      );

      return stores.map((s) => ({
        buildingId: s.id,
        level: s.level,
        status: s.status,
        listings: listings
          .filter((l) => l.building_id === s.id)
          .map((l) => {
            const p = buildRetailParams(
              {
                unitsPerDayPerLevel: Number(l.units_per_day_per_level),
                level: l.level,
                priceCents: l.price_cents,
                referencePriceCents: l.reference_price_cents,
                bonusBp,
              },
              cfg,
            );
            return {
              id: l.id,
              resourceSlug: l.resource_slug,
              resourceName: l.resource_name,
              pricePerUnit: l.price_cents,
              shelfQuantity: Number(l.shelf_quantity),
              saturationPct: Math.min(100, Math.round((Number(l.saturation) / cfg.saturacaoReferencia) * 100)),
              potentialPerDay: Math.round(potentialPerHour(p, Number(l.saturation)) * 24 * 10) / 10,
              soldTotal: Number(l.sold_total),
              revenueTotal: Number(l.revenue_total_cents),
              priceBounds: priceBounds(l.reference_price_cents, cfg.precoMinimoPercentual, cfg.precoMaximoPercentual),
            };
          }),
      }));
    });
  }

  // ---------- escrita ----------

  /**
   * Define o preço de um recurso na loja e, se informado, move unidades do estoque da empresa para a prateleira.
   * Preço novo vale a partir da liquidação seguinte: a liquidação anterior (com o preço antigo) roda antes da troca.
   */
  async stock(
    userId: string,
    companyId: string,
    input: { buildingId: string; resourceSlug: string; pricePerUnit: number; quantityToShelf: number },
  ) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const cfg = loadBalance().varejo;

      const store = await this.ownStore(client, companyId, input.buildingId);
      if (store.status !== 'pronto') throw new UnprocessableEntityException('A loja precisa estar pronta para vender');
      const res = await this.sellable(client, companyId, input.resourceSlug);

      const bounds = priceBounds(res.reference_price_cents, cfg.precoMinimoPercentual, cfg.precoMaximoPercentual);
      if (input.pricePerUnit < bounds.min || input.pricePerUnit > bounds.max) {
        throw new UnprocessableEntityException(`Preço fora da faixa permitida (${bounds.min} a ${bounds.max} centavos por unidade)`);
      }

      const { rows } = await client.query<{ id: string; shelf_quantity: number }>(
        `INSERT INTO retail_listings (company_id, building_id, resource_id, price_cents)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (building_id, resource_id) DO UPDATE SET price_cents = EXCLUDED.price_cents, updated_at = now()
         RETURNING id, shelf_quantity`,
        [companyId, input.buildingId, res.resource_id, input.pricePerUnit],
      );
      const listing = rows[0];

      if (input.quantityToShelf > 0) {
        const newShelf = Number(listing.shelf_quantity) + input.quantityToShelf;
        if (newShelf > cfg.loteMaximoPrateleira) {
          throw new UnprocessableEntityException(`Prateleira acima do limite de ${cfg.loteMaximoPrateleira} unidades`);
        }
        await debitMaterials(client, companyId, { [input.resourceSlug]: input.quantityToShelf }, 'prateleira', listing.id);
        await client.query('UPDATE retail_listings SET shelf_quantity = $2, updated_at = now() WHERE id = $1', [listing.id, newShelf]);
        await client.query(
          `INSERT INTO retail_shelf_movements (listing_id, delta, balance_after, reason) VALUES ($1, $2, $3, 'abastecer')`,
          [listing.id, input.quantityToShelf, newShelf],
        );
      }

      const { rows: after } = await client.query<{ shelf_quantity: number; price_cents: number }>(
        'SELECT shelf_quantity, price_cents FROM retail_listings WHERE id = $1',
        [listing.id],
      );
      return {
        id: listing.id,
        buildingId: input.buildingId,
        resourceSlug: input.resourceSlug,
        pricePerUnit: Number(after[0].price_cents),
        shelfQuantity: Number(after[0].shelf_quantity),
      };
    });
  }

  /** Devolve unidades da prateleira ao estoque da empresa. */
  async withdraw(userId: string, companyId: string, listingId: string, quantity: number) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);

      const { rows } = await client.query<{ shelf_quantity: number; slug: string }>(
        `SELECT l.shelf_quantity, r.slug
           FROM retail_listings l JOIN resources r ON r.id = l.resource_id
          WHERE l.id = $1 AND l.company_id = $2 FOR UPDATE OF l`,
        [listingId, companyId],
      );
      if (!rows[0]) throw new NotFoundException('Prateleira não encontrada');
      const current = Number(rows[0].shelf_quantity);
      if (current < quantity) throw new UnprocessableEntityException(`Prateleira tem apenas ${current} unidades`);

      const newShelf = current - quantity;
      await client.query('UPDATE retail_listings SET shelf_quantity = $2, updated_at = now() WHERE id = $1', [listingId, newShelf]);
      await creditMaterials(client, companyId, { [rows[0].slug]: quantity }, 'prateleira_retirada', listingId);
      await client.query(
        `INSERT INTO retail_shelf_movements (listing_id, delta, balance_after, reason) VALUES ($1, $2, $3, 'retirar')`,
        [listingId, -quantity, newShelf],
      );
      return { listingId, shelfQuantity: newShelf, withdrawn: quantity };
    });
  }

  // ---------- internos ----------

  private async ownStore(client: PoolClient, companyId: string, buildingId: string) {
    const { rows } = await client.query<{ id: string; status: string }>(
      `SELECT b.id, b.status FROM buildings b JOIN building_types bt ON bt.id = b.building_type_id
        WHERE b.id = $1 AND b.company_id = $2 AND bt.slug = 'loja'`,
      [buildingId, companyId],
    );
    if (!rows[0]) throw new NotFoundException('Loja não encontrada');
    return rows[0];
  }

  /** Recurso vendável no reino da empresa (existe linha em retail_demand). */
  private async sellable(client: PoolClient, companyId: string, slug: string) {
    const { rows } = await client.query<{ resource_id: number; reference_price_cents: number }>(
      `SELECT r.id AS resource_id, r.reference_price_cents
         FROM resources r
         JOIN companies c ON c.id = $1
         JOIN retail_demand rd ON rd.resource_id = r.id AND rd.realm_id = c.realm_id
        WHERE r.slug = $2`,
      [companyId, slug],
    );
    if (!rows[0]) throw new UnprocessableEntityException('Recurso não vendido no varejo deste reino');
    return rows[0];
  }
}
