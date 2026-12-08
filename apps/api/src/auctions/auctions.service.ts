import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Db } from '../db/db.module';
import { loadBalance } from '../config/balance';
import { companyMaxQuality, creditInventoryById, creditMoney, debitMaterials, debitMoney, lockCompany } from '../economy/economy';
import { settleCompany } from '../economy/settlement';
import { tradeFee } from '../market/market.math';
import { minNextBid } from '../missions/missions.math';

interface AuctionRow {
  id: string;
  realm_id: number;
  seller_company_id: string;
  resource_id: number;
  quality: number;
  quantity: number;
  current_price_cents: number;
  leader_company_id: string | null;
  bids_count: number;
  status: string;
  ends_at: Date;
}

@Injectable()
export class AuctionsService {
  constructor(private readonly db: Db) {}

  /** Leilões abertos do reino. Fecha os vencidos antes de listar. */
  async open(realmSlug: string) {
    const { rows: realm } = await this.db.query<{ id: number }>('SELECT id FROM realms WHERE slug = $1', [realmSlug]);
    if (!realm[0]) throw new NotFoundException('Reino não encontrado');
    await this.closeDue(realm[0].id);
    const incBp = loadBalance().leiloes.incrementoMinimoLanceBp;
    const { rows } = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      quality: number;
      quantity: number;
      starting_price_cents: number;
      current_price_cents: number;
      bids_count: number;
      ends_at: Date;
      seller: string;
    }>(
      `SELECT a.id, r.slug, r.name, a.quality, a.quantity, a.starting_price_cents, a.current_price_cents, a.bids_count,
              a.ends_at, s.name AS seller
         FROM auctions a JOIN resources r ON r.id = a.resource_id JOIN companies s ON s.id = a.seller_company_id
        WHERE a.realm_id = $1 AND a.status = 'aberta'
        ORDER BY a.ends_at, a.id LIMIT 50`,
      [realm[0].id],
    );
    return rows.map((a) => ({
      id: a.id,
      resourceSlug: a.slug,
      resourceName: a.name,
      quality: a.quality,
      quantity: Number(a.quantity),
      startingPriceCents: Number(a.starting_price_cents),
      currentPriceCents: Number(a.current_price_cents),
      minNextBidCents: minNextBid(Number(a.current_price_cents), a.bids_count > 0, incBp),
      bids: a.bids_count,
      seller: a.seller,
      endsAt: a.ends_at.toISOString(),
    }));
  }

  /** Abre leilão: o lote sai do estoque na qualidade anunciada e fica em custódia até fechar. */
  async create(
    userId: string,
    companyId: string,
    input: { resourceSlug: string; quality: number; quantity: number; startingPriceCents: number; durationHours: number },
  ) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const cfg = loadBalance().leiloes;

      if (input.quality > (await companyMaxQuality(client, companyId))) {
        throw new UnprocessableEntityException(`Pesquisa insuficiente para leiloar a qualidade Q${input.quality}`);
      }
      if (input.quantity > cfg.quantidadeMaximaLote) {
        throw new UnprocessableEntityException(`Lote máximo é ${cfg.quantidadeMaximaLote} unidades`);
      }
      if (input.durationHours < cfg.duracaoMinimaHoras || input.durationHours > cfg.duracaoMaximaHoras) {
        throw new UnprocessableEntityException(`Duração entre ${cfg.duracaoMinimaHoras} e ${cfg.duracaoMaximaHoras} horas`);
      }
      const res = await client.query<{ id: number; name: string }>('SELECT id, name FROM resources WHERE slug = $1', [input.resourceSlug]);
      if (!res.rows[0]) throw new NotFoundException('Recurso não encontrado');
      const realmId = (await client.query<{ realm_id: number }>('SELECT realm_id FROM companies WHERE id = $1', [companyId])).rows[0].realm_id;

      const { rows } = await client.query<{ id: string; ends_at: Date }>(
        `INSERT INTO auctions (realm_id, seller_company_id, resource_id, quality, quantity, starting_price_cents, current_price_cents, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6, now() + make_interval(hours => $7))
         RETURNING id, ends_at`,
        [realmId, companyId, res.rows[0].id, input.quality, input.quantity, input.startingPriceCents, input.durationHours],
      );
      await debitMaterials(client, companyId, { [input.resourceSlug]: input.quantity }, 'leilao', rows[0].id, input.quality);
      return { id: rows[0].id, endsAt: rows[0].ends_at.toISOString() };
    });
  }

  /**
   * Dá um lance. O valor fica retido na empresa; o líder anterior recebe o dele de volta.
   * Trava as empresas envolvidas numa só consulta, em ordem de id, antes do leilão (mesma ordem do mercado).
   */
  async bid(userId: string, companyId: string, auctionId: string, amountCents: number) {
    const head = await this.db.query<{ realm_id: number }>('SELECT realm_id FROM auctions WHERE id = $1', [auctionId]);
    if (!head.rows[0]) throw new NotFoundException('Leilão não encontrado');
    await this.closeDue(head.rows[0].realm_id);

    return this.db.withTransaction(async (client) => {
      const own = await client.query('SELECT 1 FROM companies WHERE id = $1 AND user_id = $2', [companyId, userId]);
      if (!own.rowCount) throw new NotFoundException('Empresa não encontrada');
      const peek = await client.query<{ leader_company_id: string | null; seller_company_id: string }>(
        'SELECT leader_company_id, seller_company_id FROM auctions WHERE id = $1',
        [auctionId],
      );
      const ids = [...new Set([companyId, peek.rows[0].leader_company_id].filter((x): x is string => !!x))].sort();
      await client.query('SELECT id FROM companies WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
      await settleCompany(client, companyId);

      const { rows } = await client.query<AuctionRow>('SELECT * FROM auctions WHERE id = $1 FOR UPDATE', [auctionId]);
      const a = rows[0];
      if (a.leader_company_id !== peek.rows[0].leader_company_id) throw new ConflictException('O líder mudou, tente de novo');
      if (a.status !== 'aberta' || a.ends_at.getTime() <= Date.now()) throw new ConflictException('Leilão encerrado');
      if (a.seller_company_id === companyId) throw new UnprocessableEntityException('Você não pode dar lance no seu próprio leilão');
      if (a.leader_company_id === companyId) throw new UnprocessableEntityException('Você já é o maior lance');

      const current = Number(a.current_price_cents);
      const min = minNextBid(current, a.bids_count > 0, loadBalance().leiloes.incrementoMinimoLanceBp);
      if (amountCents < min) throw new UnprocessableEntityException(`Lance mínimo é ${min} centavos`);

      await debitMoney(client, companyId, amountCents, 'lance_leilao', { leilao: auctionId });
      if (a.leader_company_id) {
        await creditMoney(client, a.leader_company_id, current, 'reembolso_lance', { leilao: auctionId });
      }
      await client.query(
        'UPDATE auctions SET current_price_cents = $2, leader_company_id = $3, bids_count = bids_count + 1 WHERE id = $1',
        [auctionId, amountCents, companyId],
      );
      return { id: auctionId, currentPriceCents: amountCents, minNextBidCents: minNextBid(amountCents, true, loadBalance().leiloes.incrementoMinimoLanceBp) };
    });
  }

  /** Meus leilões (como vendedor), com o resultado de cada um. */
  async mine(userId: string, companyId: string) {
    return this.db.withTransaction(async (client) => {
      await lockCompany(client, userId, companyId);
      await settleCompany(client, companyId);
      const { rows } = await client.query(
        `SELECT a.id, r.slug, a.quality, a.quantity, a.current_price_cents, a.bids_count, a.status, a.fee_cents, a.ends_at
           FROM auctions a JOIN resources r ON r.id = a.resource_id
          WHERE a.seller_company_id = $1 ORDER BY a.created_at DESC LIMIT 50`,
        [companyId],
      );
      return rows.map((r) => ({
        id: r.id,
        resourceSlug: r.slug,
        quality: r.quality,
        quantity: Number(r.quantity),
        currentPriceCents: Number(r.current_price_cents),
        bids: r.bids_count,
        status: r.status,
        feeCents: Number(r.fee_cents),
        endsAt: new Date(r.ends_at).toISOString(),
      }));
    });
  }

  /** Fecha os leilões vencidos do reino, um por transação. */
  private async closeDue(realmId: number): Promise<void> {
    const { rows } = await this.db.query<{ id: string }>(
      "SELECT id FROM auctions WHERE realm_id = $1 AND status = 'aberta' AND ends_at <= now() ORDER BY ends_at LIMIT 100",
      [realmId],
    );
    for (const r of rows) await this.closeOne(r.id);
  }

  /**
   * Fecha um leilão. Com lance: o líder recebe o lote, o vendedor recebe o lance menos a taxa.
   * Sem lance: o lote volta ao vendedor. Trava empresas (ordem de id) e depois o leilão, e revalida o líder.
   */
  private async closeOne(auctionId: string): Promise<void> {
    await this.db.withTransaction(async (client) => {
      const peek = await client.query<{ seller_company_id: string; leader_company_id: string | null }>(
        'SELECT seller_company_id, leader_company_id FROM auctions WHERE id = $1',
        [auctionId],
      );
      if (!peek.rows[0]) return;
      const ids = [...new Set([peek.rows[0].seller_company_id, peek.rows[0].leader_company_id].filter((x): x is string => !!x))].sort();
      await client.query('SELECT id FROM companies WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);

      const { rows } = await client.query<AuctionRow>(
        "SELECT * FROM auctions WHERE id = $1 AND status = 'aberta' AND ends_at <= now() FOR UPDATE",
        [auctionId],
      );
      const a = rows[0];
      if (!a || a.leader_company_id !== peek.rows[0].leader_company_id) return; // já fechado ou líder mudou: tenta depois

      if (a.leader_company_id) {
        const price = Number(a.current_price_cents);
        const fee = tradeFee(price, loadBalance().mercado.taxaTransacaoBp);
        await creditMoney(client, a.seller_company_id, price - fee, 'venda_leilao', { leilao: auctionId });
        await creditInventoryById(client, a.leader_company_id, a.resource_id, a.quality, Number(a.quantity), 'compra_leilao', auctionId);
        await client.query("UPDATE auctions SET status = 'vendida', fee_cents = $2, closed_at = now() WHERE id = $1", [auctionId, fee]);
      } else {
        await creditInventoryById(client, a.seller_company_id, a.resource_id, a.quality, Number(a.quantity), 'devolucao_leilao', auctionId);
        await client.query("UPDATE auctions SET status = 'sem_lances', closed_at = now() WHERE id = $1", [auctionId]);
      }
    });
  }
}
