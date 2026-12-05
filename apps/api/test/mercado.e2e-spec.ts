import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AddressInfo } from 'node:net';
import { io as ioClient, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Mercado (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let port: number;

  beforeAll(async () => {
    await runMigrations(process.env.DATABASE_URL!);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    await app.listen(0);
    port = (app.getHttpServer().address() as AddressInfo).port;
    db = app.get(Db);
  });

  beforeEach(async () => {
    await db.query('TRUNCATE users CASCADE');
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  type S = { auth: Record<string, string>; companyId: string; token: string };

  async function company(realmSlug = 'iniciante', money = 100_000_000): Promise<S> {
    const reg = await http()
      .post('/api/auth/register')
      .send({ email: `m${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Merc ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug, name }).expect(201);
    const s = { auth, companyId: comp.body.id as string, token: reg.body.token as string };
    // Zera o kit inicial: os testes do mercado controlam o estoque exato (grant).
    await db.query('UPDATE inventory SET quantity = 0 WHERE company_id = $1', [s.companyId]);
    await setMoney(s.companyId, money);
    return s;
  }

  async function grant(companyId: string, slug: string, qty: number) {
    await db.query(
      `INSERT INTO inventory (company_id, resource_id, quality, quantity)
       SELECT $1, id, 0, $3 FROM resources WHERE slug = $2
       ON CONFLICT (company_id, resource_id, quality) DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity`,
      [companyId, slug, qty],
    );
  }

  async function stock(companyId: string, slug: string): Promise<number> {
    const r = await db.query<{ q: number }>(
      `SELECT COALESCE((SELECT i.quantity FROM inventory i JOIN resources r ON r.id = i.resource_id
                         WHERE i.company_id = $1 AND r.slug = $2 AND i.quality = 0), 0)::bigint AS q`,
      [companyId, slug],
    );
    return Number(r.rows[0].q);
  }

  async function money(companyId: string): Promise<number> {
    return (await db.query<{ money_cents: number }>('SELECT money_cents FROM companies WHERE id = $1', [companyId])).rows[0].money_cents;
  }

  async function setMoney(companyId: string, target: number) {
    const cur = await money(companyId);
    await db.query('UPDATE companies SET money_cents = $2 WHERE id = $1', [companyId, target]);
    await db.query(
      "INSERT INTO transactions_ledger (company_id, kind, amount_cents, balance_after_cents) VALUES ($1, 'ajuste_teste', $2, $3)",
      [companyId, target - cur, target],
    );
  }

  async function expectLedgerBalances(companyId: string) {
    const r = await db.query<{ money_cents: number; sum: number }>(
      `SELECT c.money_cents, COALESCE((SELECT sum(amount_cents) FROM transactions_ledger l WHERE l.company_id = c.id), 0)::bigint AS sum
         FROM companies c WHERE c.id = $1`,
      [companyId],
    );
    expect(Number(r.rows[0].sum)).toBe(r.rows[0].money_cents);
  }

  const sell = (s: S, resourceSlug: string, quantity: number, pricePerUnit: number, quality?: number) =>
    http()
      .post(`/api/companies/${s.companyId}/market/orders`)
      .set(s.auth)
      .send({ resourceSlug, quantity, pricePerUnit, ...(quality === undefined ? {} : { quality }) });

  const buy = (s: S, resourceSlug: string, quantity: number, minQuality?: number) =>
    http()
      .post(`/api/companies/${s.companyId}/market/buy`)
      .set(s.auth)
      .send({ resourceSlug, quantity, ...(minQuality === undefined ? {} : { minQuality }) });

  async function orderOf(s: S, resourceSlug: string) {
    const r = await db.query<{ id: string }>(
      `SELECT o.id FROM market_orders o JOIN resources r ON r.id = o.resource_id
        WHERE o.seller_company_id = $1 AND r.slug = $2 ORDER BY o.created_at DESC LIMIT 1`,
      [s.companyId, resourceSlug],
    );
    return r.rows[0].id;
  }

  /** Conservação de bens: total de um recurso (estoque de todas as empresas + ofertas abertas) não muda. */
  async function totalGoods(slug: string): Promise<number> {
    const inv = await db.query<{ q: number }>(
      `SELECT COALESCE(SUM(i.quantity), 0)::bigint AS q FROM inventory i JOIN resources r ON r.id = i.resource_id WHERE r.slug = $1`,
      [slug],
    );
    const open = await db.query<{ q: number }>(
      `SELECT COALESCE(SUM(o.quantity_remaining), 0)::bigint AS q FROM market_orders o JOIN resources r ON r.id = o.resource_id
        WHERE r.slug = $1 AND o.status = 'aberta'`,
      [slug],
    );
    return Number(inv.rows[0].q) + Number(open.rows[0].q);
  }

  describe('vender', () => {
    it('lista oferta: produto e transporte saem do estoque (custódia) e o transporte é proporcional', async () => {
      const v = await company();
      await grant(v.companyId, 'tabuas', 300);
      await grant(v.companyId, 'transporte', 3);
      const res = await sell(v, 'tabuas', 250, 400).expect(201);
      expect(res.body).toMatchObject({ quantity: 250, pricePerUnit: 400, transportReserved: 3 });
      expect(await stock(v.companyId, 'tabuas')).toBe(50);
      expect(await stock(v.companyId, 'transporte')).toBe(0);
      await expectLedgerBalances(v.companyId);
    });

    it('sem transporte suficiente: 422 e nada sai do estoque', async () => {
      const v = await company();
      await grant(v.companyId, 'tabuas', 300);
      const res = await sell(v, 'tabuas', 250, 400).expect(422);
      expect(res.body.message).toContain('transporte');
      expect(await stock(v.companyId, 'tabuas')).toBe(300);
      const n = await db.query('SELECT count(*)::int AS n FROM market_orders');
      expect(n.rows[0].n).toBe(0);
    });

    it('preço fora da faixa do preço de referência (10% a 1000%) é recusado', async () => {
      const v = await company();
      await grant(v.companyId, 'tabuas', 100);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 10, 10).expect(422); // mínimo 50
      await sell(v, 'tabuas', 10, 6000).expect(422); // máximo 5000
      await sell(v, 'tabuas', 10, 500).expect(201);
    });

    it('qualidade acima da pesquisa é recusada até a fase 6', async () => {
      const v = await company();
      await grant(v.companyId, 'tabuas', 100);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 10, 500, 2).expect(422);
    });

    it('cancelar devolve o produto e o transporte não usado; oferta concluída não cancela', async () => {
      const v = await company();
      await grant(v.companyId, 'tabuas', 300);
      await grant(v.companyId, 'transporte', 3);
      await sell(v, 'tabuas', 250, 400).expect(201);
      const id = await orderOf(v, 'tabuas');
      const b = await company();
      await setMoney(b.companyId, 100_000_000);
      await buy(b, 'tabuas', 100).expect(201); // vende 100 de 250; usou 1 transporte
      await http().delete(`/api/companies/${v.companyId}/market/orders/${id}`).set(v.auth).expect(200);
      expect(await stock(v.companyId, 'tabuas')).toBe(50 + 150); // sobra + não vendido
      expect(await stock(v.companyId, 'transporte')).toBe(2); // 3 reservados - 1 usado
      await http().delete(`/api/companies/${v.companyId}/market/orders/${id}`).set(v.auth).expect(409);
      await expectLedgerBalances(v.companyId);
    });

    it('não se cancela oferta de outra empresa (404)', async () => {
      const v = await company();
      const other = await company();
      await grant(v.companyId, 'tabuas', 100);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 100, 500).expect(201);
      const id = await orderOf(v, 'tabuas');
      await http().delete(`/api/companies/${other.companyId}/market/orders/${id}`).set(other.auth).expect(404);
    });
  });

  describe('comprar', () => {
    it('compra com taxa de 3% do vendedor; comprador paga o bruto e recebe o produto com a qualidade da oferta', async () => {
      const v = await company();
      const b = await company();
      await grant(v.companyId, 'tabuas', 100);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 100, 400).expect(201);
      const before = { buyer: await money(b.companyId), seller: await money(v.companyId) };

      const res = await buy(b, 'tabuas', 100).expect(201);
      expect(res.body).toMatchObject({ requested: 100, filled: 100, spent: 40000 });
      expect(before.buyer - (await money(b.companyId))).toBe(40000);
      expect((await money(v.companyId)) - before.seller).toBe(40000 - 1200); // taxa 3% = 1200
      expect(await stock(b.companyId, 'tabuas')).toBe(100);
      const trade = await db.query('SELECT gross_cents, fee_cents, quantity FROM market_trades');
      expect(trade.rows).toEqual([{ gross_cents: 40000, fee_cents: 1200, quantity: 100 }]);
      await expectLedgerBalances(v.companyId);
      await expectLedgerBalances(b.companyId);
    });

    it('compra pela oferta mais barata primeiro', async () => {
      const caro = await company();
      const barato = await company();
      const b = await company();
      for (const s of [caro, barato]) {
        await grant(s.companyId, 'tabuas', 50);
        await grant(s.companyId, 'transporte', 1);
      }
      await sell(caro, 'tabuas', 50, 600).expect(201);
      await sell(barato, 'tabuas', 50, 450).expect(201);
      const res = await buy(b, 'tabuas', 30).expect(201);
      expect(res.body.fills).toEqual([expect.objectContaining({ quantity: 30, pricePerUnit: 450 })]);
    });

    it('qualidade mínima filtra as ofertas; sem oferta válida: 422', async () => {
      const v = await company();
      const b = await company();
      await grant(v.companyId, 'tabuas', 50);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 50, 500).expect(201);
      const res = await buy(b, 'tabuas', 10, 1).expect(422);
      expect(res.body.message).toContain('Sem ofertas');
    });

    it('não compra da própria oferta', async () => {
      const v = await company();
      await grant(v.companyId, 'tabuas', 50);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 50, 500).expect(201);
      await buy(v, 'tabuas', 10).expect(422);
    });

    it('pedido maior que a oferta: compra o que existe (parcial), sem erro', async () => {
      const v = await company();
      const b = await company();
      await grant(v.companyId, 'tabuas', 40);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 40, 500).expect(201);
      const res = await buy(b, 'tabuas', 100).expect(201);
      expect(res.body).toMatchObject({ requested: 100, filled: 40 });
    });

    it('caixa limita a compra (parcial) e sem caixa nenhum: 422', async () => {
      const v = await company();
      const b = await company();
      await grant(v.companyId, 'tabuas', 100);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 100, 500).expect(201);
      await setMoney(b.companyId, 1200); // dá para 2 unidades a 500
      const res = await buy(b, 'tabuas', 100).expect(201);
      expect(res.body.filled).toBe(2);
      await expectLedgerBalances(b.companyId);
      const poor = await company();
      await setMoney(poor.companyId, 0);
      await buy(poor, 'tabuas', 1).expect(422);
    });

    it('livro de ofertas agrega por preço e o histórico mostra o negócio', async () => {
      const v = await company();
      const b = await company();
      await grant(v.companyId, 'tabuas', 300);
      await grant(v.companyId, 'transporte', 3);
      await sell(v, 'tabuas', 100, 500).expect(201);
      await sell(v, 'tabuas', 200, 500).expect(201);
      const book = await http().get('/api/market/iniciante/tabuas/book').set(b.auth).expect(200);
      expect(book.body.levels).toEqual([{ price: 500, quantity: 300, orders: 2 }]);
      expect(book.body.bestPrice).toBe(500);

      await buy(b, 'tabuas', 50).expect(201);
      const hist = await http().get('/api/market/iniciante/tabuas/history?days=7').set(b.auth).expect(200);
      expect(hist.body).toEqual([expect.objectContaining({ trades: 1, volume: 50, minPrice: 500, avgPrice: 500 })]);
    });

    it('ofertas de outro reino não aparecem', async () => {
      const v = await company('avancado');
      const b = await company('iniciante');
      await grant(v.companyId, 'tabuas', 50);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 50, 500).expect(201);
      await buy(b, 'tabuas', 10).expect(422);
    });
  });

  describe('concorrência', () => {
    it('duas compras disputam a última oferta: o total vendido é exato e nenhum bem é criado', async () => {
      const v = await company();
      const b1 = await company();
      const b2 = await company();
      await grant(v.companyId, 'tabuas', 100);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 100, 500).expect(201);
      const goodsBefore = await totalGoods('tabuas');

      const results = await Promise.all([buy(b1, 'tabuas', 100), buy(b2, 'tabuas', 100)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      const bought = (await stock(b1.companyId, 'tabuas')) + (await stock(b2.companyId, 'tabuas'));
      expect(bought).toBe(100);
      expect(await totalGoods('tabuas')).toBe(goodsBefore);
      await expectLedgerBalances(b1.companyId);
      await expectLedgerBalances(b2.companyId);
    });

    it('compras que se cruzam (A compra de B enquanto B compra de A) terminam sem deadlock e conservam bens', async () => {
      const a = await company();
      const b = await company();
      await grant(a.companyId, 'tabuas', 50);
      await grant(a.companyId, 'transporte', 1);
      await grant(b.companyId, 'tabuas', 50);
      await grant(b.companyId, 'transporte', 1);
      await sell(a, 'tabuas', 50, 500).expect(201);
      await sell(b, 'tabuas', 50, 500).expect(201);
      const goodsBefore = await totalGoods('tabuas');

      const results = await Promise.all([buy(a, 'tabuas', 50), buy(b, 'tabuas', 50)]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(await totalGoods('tabuas')).toBe(goodsBefore);
      await expectLedgerBalances(a.companyId);
      await expectLedgerBalances(b.companyId);
    });

    it('cancelar e comprar a mesma oferta ao mesmo tempo: o bem nunca é duplicado', async () => {
      const v = await company();
      const b = await company();
      await grant(v.companyId, 'tabuas', 100);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 100, 500).expect(201);
      const id = await orderOf(v, 'tabuas');
      const goodsBefore = await totalGoods('tabuas');

      await Promise.all([
        buy(b, 'tabuas', 100),
        http().delete(`/api/companies/${v.companyId}/market/orders/${id}`).set(v.auth),
      ]);
      expect(await totalGoods('tabuas')).toBe(goodsBefore);
      await expectLedgerBalances(v.companyId);
      await expectLedgerBalances(b.companyId);
    });
  });

  describe('tempo real', () => {
    function connect(token?: string): Socket {
      return ioClient(`http://localhost:${port}`, { auth: token ? { token } : {}, transports: ['websocket'], forceNew: true, reconnection: false });
    }

    it('recusa conexão sem token válido: o servidor desconecta e não aceita assinatura', async () => {
      const bad = connect('lixo');
      const disconnected = new Promise<string>((resolve) => {
        bad.on('disconnect', (reason) => resolve(reason));
        setTimeout(() => resolve('timeout'), 3000);
      });
      // Pode conectar no transporte e cair logo depois; o que importa é que o servidor desconecta.
      expect(await disconnected).not.toBe('timeout');
      bad.close();
    });

    it('cliente assinado no reino recebe market:update quando há um negócio', async () => {
      const v = await company();
      const b = await company();
      await grant(v.companyId, 'tabuas', 50);
      await grant(v.companyId, 'transporte', 1);
      await sell(v, 'tabuas', 50, 500).expect(201);

      const sock = connect(b.token);
      await new Promise<void>((resolve, reject) => {
        sock.on('connect', () => resolve());
        sock.on('connect_error', reject);
      });
      const ack = await sock.timeout(3000).emitWithAck('market:subscribe', { realmSlug: 'iniciante' });
      expect(ack).toEqual({ ok: true });

      const received = new Promise<unknown>((resolve) => sock.on('market:update', resolve));
      await buy(b, 'tabuas', 10).expect(201);
      await expect(received).resolves.toEqual({ type: 'negocio', resourceSlug: 'tabuas' });
      sock.close();
    });
  });
});
