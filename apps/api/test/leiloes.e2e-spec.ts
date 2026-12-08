import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Leilões (e2e)', () => {
  let app: INestApplication;
  let db: Db;

  beforeAll(async () => {
    await runMigrations(process.env.DATABASE_URL!);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(Db);
  });

  beforeEach(async () => {
    await db.query('TRUNCATE users CASCADE');
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  type S = { auth: Record<string, string>; companyId: string };

  async function setup(): Promise<S> {
    const reg = await http()
      .post('/api/auth/register')
      .send({ email: `l${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Leil ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name }).expect(201);
    return { auth, companyId: comp.body.id as string };
  }

  async function grant(companyId: string, slug: string, qty: number) {
    await db.query(
      `INSERT INTO inventory (company_id, resource_id, quality, quantity)
       SELECT $1, id, 0, $3 FROM resources WHERE slug = $2
       ON CONFLICT (company_id, resource_id, quality) DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity`,
      [companyId, slug, qty],
    );
  }

  async function inventory(companyId: string, slug: string): Promise<number> {
    const r = await db.query<{ q: number }>(
      `SELECT COALESCE((SELECT i.quantity FROM inventory i JOIN resources r ON r.id = i.resource_id
                         WHERE i.company_id = $1 AND r.slug = $2 AND i.quality = 0), 0)::bigint AS q`,
      [companyId, slug],
    );
    return Number(r.rows[0].q);
  }

  async function money(companyId: string): Promise<number> {
    return Number((await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [companyId])).rows[0].m);
  }

  /** Leitura do reino exige login; qualquer usuário autenticado serve. */
  async function open(): Promise<any[]> {
    const reg = await http()
      .post('/api/auth/register')
      .send({ email: `v${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    return (await http().get('/api/auctions/iniciante').set('Authorization', `Bearer ${reg.body.token}`).expect(200)).body;
  }

  function createAuction(s: S, quantity: number, startingPriceCents: number, durationHours = 1) {
    return http()
      .post(`/api/companies/${s.companyId}/auctions`)
      .set(s.auth)
      .send({ resourceSlug: 'alimentos', quality: 0, quantity, startingPriceCents, durationHours });
  }

  function bid(s: S, auctionId: string, amountCents: number) {
    return http().post(`/api/companies/${s.companyId}/auctions/${auctionId}/bids`).set(s.auth).send({ amountCents });
  }

  /** Faz de conta que o leilão venceu há um minuto. */
  async function expire(auctionId: string) {
    await db.query("UPDATE auctions SET ends_at = now() - interval '1 minute' WHERE id = $1", [auctionId]);
  }

  async function expectLedgerMatchesMoney(companyId: string) {
    const { rows } = await db.query<{ money: number; sum: number }>(
      `SELECT c.money_cents AS money, COALESCE((SELECT SUM(amount_cents) FROM transactions_ledger t WHERE t.company_id = c.id), 0)::bigint AS sum
         FROM companies c WHERE c.id = $1`,
      [companyId],
    );
    expect(Number(rows[0].money)).toBe(Number(rows[0].sum));
  }

  it('lote sai do estoque ao abrir e aparece no reino com lance mínimo igual ao inicial', async () => {
    const seller = await setup();
    await grant(seller.companyId, 'alimentos', 50);
    await createAuction(seller, 50, 100_000).expect(201);
    expect(await inventory(seller.companyId, 'alimentos')).toBe(0);
    const [a] = await open();
    expect(a).toMatchObject({ resourceSlug: 'alimentos', quantity: 50, currentPriceCents: 100_000, minNextBidCents: 100_000, bids: 0 });
  });

  it('lance mínimo é respeitado; o vendedor não dá lance; o líder superado é reembolsado', async () => {
    const seller = await setup();
    const a = await setup();
    const b = await setup();
    await grant(seller.companyId, 'alimentos', 50);
    const created = await createAuction(seller, 50, 100_000).expect(201);
    const id = created.body.id;

    await bid(seller, id, 200_000).expect(422);
    await bid(a, id, 90_000).expect(422);
    await bid(a, id, 100_000).expect(201);
    expect(await money(a.companyId)).toBe(5_000_000 - 100_000);

    await bid(b, id, 104_000).expect(422); // mínimo é 105.000
    await bid(b, id, 105_000).expect(201);
    expect(await money(a.companyId)).toBe(5_000_000); // reembolsado
    expect(await money(b.companyId)).toBe(5_000_000 - 105_000);
    await expectLedgerMatchesMoney(a.companyId);
    await expectLedgerMatchesMoney(b.companyId);
  });

  it('dois lances simultâneos no mesmo valor: só um vence, sem dinheiro duplicado', async () => {
    const seller = await setup();
    const a = await setup();
    const b = await setup();
    await grant(seller.companyId, 'alimentos', 10);
    const id = (await createAuction(seller, 10, 100_000)).body.id;

    const rs = await Promise.all([bid(a, id, 100_000), bid(b, id, 100_000)]);
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    const debited = [await money(a.companyId), await money(b.companyId)].filter((m) => m !== 5_000_000);
    expect(debited).toEqual([5_000_000 - 100_000]);
    const one = await open();
    expect(one[0].bids).toBe(1);
  });

  it('ao vencer, o líder recebe o lote e o vendedor recebe o lance menos 3% de taxa', async () => {
    const seller = await setup();
    const a = await setup();
    const b = await setup();
    await grant(seller.companyId, 'alimentos', 50);
    const id = (await createAuction(seller, 50, 100_000)).body.id;
    await bid(a, id, 100_000).expect(201);
    await bid(b, id, 105_000).expect(201);

    await expire(id);
    expect(await open()).toEqual([]); // fechar acontece ao listar
    const row = (await db.query("SELECT status, fee_cents FROM auctions WHERE id = $1", [id])).rows[0];
    expect(row).toMatchObject({ status: 'vendida', fee_cents: 3_150 });
    expect(await inventory(b.companyId, 'alimentos')).toBe(50);
    expect(await money(seller.companyId)).toBe(5_000_000 + 105_000 - 3_150);
    expect(await money(a.companyId)).toBe(5_000_000);
    await expectLedgerMatchesMoney(seller.companyId);
    await expectLedgerMatchesMoney(b.companyId);
  });

  it('sem lances, o lote volta ao vendedor', async () => {
    const seller = await setup();
    await grant(seller.companyId, 'alimentos', 20);
    const id = (await createAuction(seller, 20, 100_000)).body.id;
    expect(await inventory(seller.companyId, 'alimentos')).toBe(0);
    await expire(id);
    await open();
    const row = (await db.query('SELECT status FROM auctions WHERE id = $1', [id])).rows[0];
    expect(row.status).toBe('sem_lances');
    expect(await inventory(seller.companyId, 'alimentos')).toBe(20);
  });
});
