import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { loadBalance } from '../config/balance';
import { companyMaxQuality, creditInventoryById, creditMoney, debitMaterials, debitMoney, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import { MarketGateway } from './market.gateway';
import { affordableUnits, priceBounds, tradeFee, transportNeeded, transportRefund } from './market.math';
import { qualityMultiplierBp } from '../research/research.math';

interface ResourceRow {
  id: number;
  slug: string;
  name: string;
  reference_price_cents: number;
}

@Injectable()
export class MarketService {
  constructor(
    private readonly db: Db,
    private readonly gateway: MarketGateway,
  ) {}

  // ---------- leitura ----------

  async book(realmSlug: string, resourceSlug: string, quality: number) {
    const realm = await this.realmBySlug(realmSlug);
    const res = await this.resourceBySlug(resourceSlug);
    const levels = await this.db.query<{ price: number; quantity: number; orders: number }>(
      `SELECT price_cents AS price, SUM(quantity_remaining)::bigint AS quantity, COUNT(*)::int AS orders
         FROM market_orders
        WHERE realm_id = $1 AND resource_id = $2 AND quality = $3 AND status = 'aberta'
        GROUP BY price_cents ORDER BY price_cents LIMIT 50`,
      [realm.id, res.id, quality],
    );
    return {
      realm: { slug: realmSlug },
      resource: { slug: res.slug, name: res.name, referencePrice: res.reference_price_cents },
      quality,
      levels: levels.rows.map((r) => ({ price: r.price, quantity: Number(r.quantity), orders: r.orders })),
      bestPrice: levels.rows[0]?.price ?? null,
    };
  }

  async history(realmSlug: string, resourceSlug: string, days: number) {
    const realm = await this.realmBySlug(realmSlug);
    const res = await this.resourceBySlug(resourceSlug);
    const { rows } = await this.db.query<{ day: Date; trades: number; volume: number; min: number; max: number; avg: number }>(
      `SELECT date_trunc('day', created_at) AS day, COUNT(*)::int AS trades,
              SUM(quantity)::bigint AS volume, MIN(price_cents) AS min, MAX(price_cents) AS max,
              (SUM(gross_cents)::numeric / NULLIF(SUM(quantity), 0))::float8 AS avg
         FROM market_trades
        WHERE realm_id = $1 AND resource_id = $2 AND created_at > now() - make_interval(days => $3)
        GROUP BY 1 ORDER BY 1`,
      [realm.id, res.id, days],
    );
    return rows.map((r) => ({
      day: r.day.toISOString().slice(0, 10),
      trades: r.trades,
      volume: Number(r.volume),
      minPrice: r.min,
      maxPrice: r.max,
      avgPrice: Math.round(r.avg),
    }));
  }

  async myOrders(userId: string, companyId: string) {
    await this.ownCompany(userId, companyId);
    const { rows } = await this.db.query(
      `SELECT o.id, r.slug AS resource_slug, o.quality, o.price_cents, o.quantity_total, o.quantity_remaining,
              o.quantity_filled, o.transport_reserved, o.status, o.created_at
         FROM market_orders o JOIN resources r ON r.id = o.resource_id
        WHERE o.seller_company_id = $1 ORDER BY o.created_at DESC LIMIT 100`,
      [companyId],
    );
    return rows;
  }

  // ---------- vender ----------

  async createOrder(
    userId: string,
    companyId: string,
    input: { resourceSlug: string; quality: number; pricePerUnit: number; quantity: number },
  ) {
    const b = loadBalance();
    const out = await this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const realmId = (await client.query<{ realm_id: number }>('SELECT realm_id FROM companies WHERE id = $1', [companyId])).rows[0].realm_id;
      const res = await this.resourceBySlug(input.resourceSlug, client);

      const maxQuality = await companyMaxQuality(client, companyId);
      if (input.quality > maxQuality) {
        throw new UnprocessableEntityException(`Pesquisa insuficiente para vender a qualidade Q${input.quality}`);
      }
      if (input.quantity > b.mercado.loteMaximoOrdem) {
        throw new UnprocessableEntityException(`Quantidade máxima por oferta é ${b.mercado.loteMaximoOrdem}`);
      }
      if (res.reference_price_cents > 0) {
        // Produto de qualidade maior vale mais: a referência sobe com o nível de qualidade.
        const ref = Math.round((res.reference_price_cents * qualityMultiplierBp(input.quality, b.pesquisa.premioPrecoPorNivelBp)) / 10000);
        const { min, max } = priceBounds(ref, b.mercado.precoMinimoPercentual, b.mercado.precoMaximoPercentual);
        if (input.pricePerUnit < min || input.pricePerUnit > max) {
          throw new UnprocessableEntityException(`Preço deve ficar entre ${min} e ${max} centavos por unidade`);
        }
      }

      const transport = transportNeeded(input.quantity, b.mercado.capacidadePorUnidadeTransporte);
      const { rows } = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO market_orders (realm_id, seller_company_id, resource_id, quality, price_cents,
                                    quantity_total, quantity_remaining, transport_reserved)
         VALUES ($1, $2, $3, $4, $5, $6, $6, $7) RETURNING id, created_at`,
        [realmId, companyId, res.id, input.quality, input.pricePerUnit, input.quantity, transport],
      );
      const orderId = rows[0].id;
      // Custódia: produto e transporte saem do estoque e ficam na oferta.
      // Produto sai na qualidade anunciada; transporte é sempre Q0 (ver D-022).
      await debitMaterials(client, companyId, { [res.slug]: input.quantity }, 'venda_mercado', orderId, input.quality);
      await debitMaterials(client, companyId, { transporte: transport }, 'venda_mercado', orderId, 0);
      return { id: orderId, realmId, resourceSlug: res.slug, quality: input.quality, pricePerUnit: input.pricePerUnit, quantity: input.quantity, transportReserved: transport, createdAt: rows[0].created_at.toISOString() };
    });
    this.gateway.emitUpdate(out.realmId, { type: 'oferta_criada', resourceSlug: out.resourceSlug });
    const { realmId: _r, ...view } = out;
    return view;
  }

  async cancelOrder(userId: string, companyId: string, orderId: string) {
    const out = await this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const o = await this.orderForUpdate(client, orderId, companyId);
      if (o.status !== 'aberta') throw new ConflictException('Esta oferta não está mais aberta');
      await this.finishOrder(client, o, 'cancelada');
      return { realmId: o.realm_id, resourceSlug: o.resource_slug };
    });
    this.gateway.emitUpdate(out.realmId, { type: 'oferta_cancelada', resourceSlug: out.resourceSlug });
    return { id: orderId, status: 'cancelada' };
  }

  // ---------- comprar ----------

  /**
   * Compra `quantity` unidades pelas ofertas mais baratas que atendem `minQuality`.
   * Trava, numa única consulta e em ordem de id, todas as empresas envolvidas (compradora
   * e vendedoras). Assim duas compras que se cruzam não entram em deadlock.
   */
  async buy(userId: string, companyId: string, input: { resourceSlug: string; minQuality: number; quantity: number }) {
    const b = loadBalance();
    const out = await this.db.withTransaction(async (client) => {
      const own = await client.query<{ realm_id: number }>('SELECT realm_id FROM companies WHERE id = $1 AND user_id = $2', [companyId, userId]);
      if (!own.rows[0]) throw new NotFoundException('Empresa não encontrada');
      const realmId = own.rows[0].realm_id;
      const res = await this.resourceBySlug(input.resourceSlug, client);

      const cand = await client.query<{ id: string; seller_company_id: string }>(
        `SELECT id, seller_company_id FROM market_orders
          WHERE realm_id = $1 AND resource_id = $2 AND quality >= $3 AND status = 'aberta'
            AND seller_company_id <> $4
          ORDER BY price_cents, created_at, id LIMIT 500`,
        [realmId, res.id, input.minQuality, companyId],
      );
      if (cand.rows.length === 0) throw new UnprocessableEntityException('Sem ofertas disponíveis para este pedido');

      const ids = [...new Set([companyId, ...cand.rows.map((r) => r.seller_company_id)])].sort();
      await client.query('SELECT id FROM companies WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
      for (const id of ids) await settleCompany(client, id);

      const orders = await client.query<OrderRow>(
        `SELECT o.*, r.slug AS resource_slug FROM market_orders o JOIN resources r ON r.id = o.resource_id
          WHERE o.id = ANY($1::uuid[]) AND o.status = 'aberta' AND o.realm_id = $2
          ORDER BY o.price_cents, o.created_at, o.id FOR UPDATE OF o`,
        [cand.rows.map((r) => r.id), realmId],
      );

      const money = (await client.query<{ money_cents: number }>('SELECT money_cents FROM companies WHERE id = $1', [companyId])).rows[0].money_cents;
      // Plano: quanto comprar de cada oferta, com o caixa como limite.
      let budget = money;
      let need = input.quantity;
      const plan: { order: OrderRow; take: number; gross: number; fee: number }[] = [];
      for (const o of orders.rows) {
        if (need <= 0) break;
        const take = affordableUnits(budget, o.price_cents, Math.min(need, o.quantity_remaining));
        if (take <= 0) continue;
        const gross = take * o.price_cents;
        plan.push({ order: o, take, gross, fee: tradeFee(gross, b.mercado.taxaTransacaoBp) });
        budget -= gross;
        need -= take;
      }
      if (plan.length === 0) {
        throw new UnprocessableEntityException(
          orders.rows.length ? 'Caixa insuficiente para comprar' : 'Sem ofertas disponíveis para este pedido',
        );
      }

      const totalGross = plan.reduce((s, p) => s + p.gross, 0);
      await debitMoney(client, companyId, totalGross, 'compra_mercado', { resource: input.resourceSlug });

      const fills: { orderId: string; quality: number; quantity: number; pricePerUnit: number; seller: string }[] = [];
      for (const p of plan) {
        const o = p.order;
        await creditMoney(client, o.seller_company_id, p.gross - p.fee, 'venda_mercado', { orderId: o.id, fee: p.fee });
        await creditInventoryById(client, companyId, o.resource_id, o.quality, p.take, 'compra_mercado', o.id);
        const newRemaining = o.quantity_remaining - p.take;
        const newFilled = o.quantity_filled + p.take;
        if (newRemaining === 0) {
          await this.finishOrder(client, { ...o, quantity_remaining: newRemaining, quantity_filled: newFilled }, 'concluida');
        } else {
          await client.query(
            'UPDATE market_orders SET quantity_remaining = $2, quantity_filled = $3, updated_at = now() WHERE id = $1',
            [o.id, newRemaining, newFilled],
          );
        }
        await client.query(
          `INSERT INTO market_trades (realm_id, order_id, buyer_company_id, seller_company_id, resource_id, quality, quantity, price_cents, gross_cents, fee_cents)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [realmId, o.id, companyId, o.seller_company_id, o.resource_id, o.quality, p.take, o.price_cents, p.gross, p.fee],
        );
        fills.push({ orderId: o.id, quality: o.quality, quantity: p.take, pricePerUnit: o.price_cents, seller: o.seller_company_id });
      }

      const filled = fills.reduce((s, f) => s + f.quantity, 0);
      return { realmId, resourceSlug: res.slug, requested: input.quantity, filled, spent: totalGross, fills: fills.map(({ seller, ...f }) => f) };
    });
    this.gateway.emitUpdate(out.realmId, { type: 'negocio', resourceSlug: out.resourceSlug });
    const { realmId: _r, ...view } = out;
    return view;
  }

  // ---------- internos ----------

  /** Encerra a oferta: devolve o que sobrou do produto (se cancelada) e o transporte não usado. */
  private async finishOrder(client: PoolClient, o: OrderRow & { quantity_remaining: number; quantity_filled: number }, status: 'concluida' | 'cancelada') {
    const b = loadBalance();
    if (status === 'cancelada' && o.quantity_remaining > 0) {
      await creditInventoryById(client, o.seller_company_id, o.resource_id, o.quality, o.quantity_remaining, 'cancelamento_mercado', o.id);
    }
    const refund = transportRefund(o.transport_reserved, o.quantity_filled, b.mercado.capacidadePorUnidadeTransporte);
    if (refund > 0) {
      const t = await this.resourceBySlug('transporte', client);
      await creditInventoryById(client, o.seller_company_id, t.id, 0, refund, 'reembolso_transporte', o.id);
    }
    await client.query(
      'UPDATE market_orders SET status = $2, quantity_remaining = 0, quantity_filled = $3, updated_at = now() WHERE id = $1',
      [o.id, status, o.quantity_filled],
    );
  }

  private async orderForUpdate(client: PoolClient, orderId: string, companyId: string): Promise<OrderRow> {
    const { rows } = await client.query<OrderRow>(
      `SELECT o.*, r.slug AS resource_slug FROM market_orders o JOIN resources r ON r.id = o.resource_id
        WHERE o.id = $1 AND o.seller_company_id = $2 FOR UPDATE OF o`,
      [orderId, companyId],
    );
    if (!rows[0]) throw new NotFoundException('Oferta não encontrada');
    return rows[0];
  }

  private async ownCompany(userId: string, companyId: string) {
    const { rows } = await this.db.query('SELECT 1 FROM companies WHERE id = $1 AND user_id = $2', [companyId, userId]);
    if (!rows[0]) throw new NotFoundException('Empresa não encontrada');
  }

  private async realmBySlug(slug: string) {
    const { rows } = await this.db.query<{ id: number }>('SELECT id FROM realms WHERE slug = $1', [slug]);
    if (!rows[0]) throw new NotFoundException('Reino não encontrado');
    return rows[0];
  }

  private async resourceBySlug(slug: string, client?: PoolClient): Promise<ResourceRow> {
    const q = 'SELECT id, slug, name, reference_price_cents FROM resources WHERE slug = $1';
    const { rows } = client ? await client.query<ResourceRow>(q, [slug]) : await this.db.query<ResourceRow>(q, [slug]);
    if (!rows[0]) throw new NotFoundException('Recurso não encontrado');
    return rows[0];
  }
}

interface OrderRow {
  id: string;
  realm_id: number;
  seller_company_id: string;
  resource_id: number;
  resource_slug: string;
  quality: number;
  price_cents: number;
  quantity_total: number;
  quantity_remaining: number;
  quantity_filled: number;
  transport_reserved: number;
  status: string;
}
