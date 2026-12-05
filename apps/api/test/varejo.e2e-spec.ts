import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Varejo NPC (e2e)', () => {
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

  async function setup() {
    const reg = await http()
      .post('/api/auth/register')
      .send({ email: `v${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Varejo ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name }).expect(201);
    const s = { auth, companyId: comp.body.id as string };
    // Mantém o kit inicial (a construção da loja consome tijolos e tábuas). Os testes de varejo
    // usam só alimentos e minério, que não fazem parte do kit.
    await fund(s.companyId, 100_000_000);
    return s;
  }

  /** Crédito de caixa com lançamento no ledger, para o invariante money = soma do ledger continuar valendo. */
  async function fund(companyId: string, cents: number) {
    await db.query('UPDATE companies SET money_cents = money_cents + $2 WHERE id = $1', [companyId, cents]);
    await db.query(
      `INSERT INTO transactions_ledger (company_id, kind, amount_cents, balance_after_cents, metadata)
       SELECT id, 'teste_fundo', $2, money_cents, '{}' FROM companies WHERE id = $1`,
      [companyId, cents],
    );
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

  async function map(s: { auth: any; companyId: string }) {
    return (await http().get(`/api/companies/${s.companyId}/map`).set(s.auth).expect(200)).body;
  }

  async function typeId(slug: string): Promise<number> {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM building_types WHERE slug = $1', [slug]);
    return rows[0].id;
  }

  /** Constrói o prédio e conclui a obra sem esperar o tempo real. Devolve o id do prédio. */
  async function readyBuilding(s: { auth: any; companyId: string }, slug: string): Promise<string> {
    const m = await map(s);
    const slot = m.slots.find((x: any) => x.building === null);
    await http()
      .post(`/api/companies/${s.companyId}/buildings`)
      .set(s.auth)
      .send({ landSlotId: slot.id, buildingTypeId: await typeId(slug) })
      .expect(201);
    await db.query(
      "UPDATE construction_jobs SET ends_at = now() - interval '1 second', starts_at = now() - interval '2 seconds' WHERE company_id = $1 AND status = 'ativo'",
      [s.companyId],
    );
    const after = await map(s);
    return after.slots.find((x: any) => x.id === slot.id).building.id;
  }

  async function demandOf(s: { auth: any }, realm = 'iniciante') {
    return (await http().get(`/api/retail/${realm}/demand`).set(s.auth).expect(200)).body as Array<{
      resourceSlug: string;
      referencePrice: number;
      minPrice: number;
      maxPrice: number;
    }>;
  }

  async function stores(s: { auth: any; companyId: string }) {
    return (await http().get(`/api/companies/${s.companyId}/retail/stores`).set(s.auth).expect(200)).body as Array<{
      buildingId: string;
      listings: Array<{ id: string; resourceSlug: string; shelfQuantity: number; soldTotal: number; revenueTotal: number; saturationPct: number; pricePerUnit: number }>;
    }>;
  }

  /** Invariante: o caixa é a soma de todos os lançamentos do ledger da empresa. */
  async function expectLedgerMatchesMoney(companyId: string) {
    const { rows } = await db.query<{ money: number; sum: number }>(
      `SELECT c.money_cents AS money, COALESCE((SELECT SUM(amount_cents) FROM transactions_ledger t WHERE t.company_id = c.id), 0)::bigint AS sum
         FROM companies c WHERE c.id = $1`,
      [companyId],
    );
    expect(Number(rows[0].money)).toBe(Number(rows[0].sum));
  }

  // ---------- testes ----------

  it('expõe a demanda do reino com faixa de preço e rejeita reino inexistente', async () => {
    const s = await setup();
    const d = await demandOf(s);
    expect(d.map((x) => x.resourceSlug).sort()).toEqual(['alimentos', 'pecas', 'tabuas']);
    const alimentos = d.find((x) => x.resourceSlug === 'alimentos')!;
    expect(alimentos.minPrice).toBeLessThanOrEqual(alimentos.referencePrice);
    expect(alimentos.maxPrice).toBeGreaterThanOrEqual(alimentos.referencePrice);
    await http().get('/api/retail/nao-existe/demand').set(s.auth).expect(404);
  });

  it('só vende recurso do varejo: insumo de produção é recusado', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    await grant(s.companyId, 'minerio', 10);
    await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'minerio', pricePerUnit: 100 })
      .expect(422);
  });

  it('só aceita loja como ponto de venda', async () => {
    const s = await setup();
    const fazenda = await readyBuilding(s, 'fazenda');
    const ref = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!.referencePrice;
    await grant(s.companyId, 'alimentos', 10);
    await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: fazenda, resourceSlug: 'alimentos', pricePerUnit: ref })
      .expect(404);
  });

  it('recusa preço fora da faixa de 10% a 1000% da referência', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    const d = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!;
    await grant(s.companyId, 'alimentos', 10);
    for (const pricePerUnit of [d.minPrice - 1, d.maxPrice + 1]) {
      await http()
        .post(`/api/companies/${s.companyId}/retail/listings`)
        .set(s.auth)
        .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit })
        .expect(422);
    }
  });

  it('abastecer move estoque da empresa para a prateleira com auditoria; sem material, nada muda', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    const ref = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!.referencePrice;
    await grant(s.companyId, 'alimentos', 100);

    const ok = await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit: ref, quantityToShelf: 40 })
      .expect(201);
    expect(ok.body).toMatchObject({ shelfQuantity: 40, pricePerUnit: ref });
    expect(await inventory(s.companyId, 'alimentos')).toBe(60);

    const mov = await db.query("SELECT delta, reason FROM retail_shelf_movements WHERE listing_id = $1", [ok.body.id]);
    expect(mov.rows).toEqual([{ delta: 40, reason: 'abastecer' }]);

    await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit: ref, quantityToShelf: 500 })
      .expect(422);
    expect(await inventory(s.companyId, 'alimentos')).toBe(60);
  });

  it('retirar devolve ao estoque; retirar mais do que há na prateleira falha', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    const ref = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!.referencePrice;
    await grant(s.companyId, 'alimentos', 50);
    const l = await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit: ref, quantityToShelf: 30 })
      .expect(201);

    await http().post(`/api/companies/${s.companyId}/retail/listings/${l.body.id}/withdraw`).set(s.auth).send({ quantity: 31 }).expect(422);
    const r = await http().post(`/api/companies/${s.companyId}/retail/listings/${l.body.id}/withdraw`).set(s.auth).send({ quantity: 10 }).expect(201);
    expect(r.body).toMatchObject({ shelfQuantity: 20, withdrawn: 10 });
    expect(await inventory(s.companyId, 'alimentos')).toBe(30);
  });

  it('liquidação vende da prateleira, credita caixa no ledger e aumenta saturação', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    const ref = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!.referencePrice;
    await grant(s.companyId, 'alimentos', 500);
    await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit: ref, quantityToShelf: 300 })
      .expect(201);

    const moneyBefore = (await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [s.companyId])).rows[0].m;
    // Simula 5 horas desde a última liquidação.
    await db.query("UPDATE retail_listings SET simulated_until = now() - interval '5 hours' WHERE company_id = $1", [s.companyId]);

    const list = await stores(s);
    const item = list[0].listings[0];
    expect(item.soldTotal).toBeGreaterThan(0);
    expect(item.shelfQuantity).toBe(300 - item.soldTotal);
    expect(item.revenueTotal).toBe(item.soldTotal * ref);
    expect(item.saturationPct).toBeGreaterThan(0);

    const moneyAfter = (await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [s.companyId])).rows[0].m;
    expect(moneyAfter - moneyBefore).toBe(item.soldTotal * ref);
    const ledger = await db.query("SELECT COUNT(*)::int AS n FROM transactions_ledger WHERE company_id = $1 AND kind = 'venda_varejo'", [s.companyId]);
    expect(ledger.rows[0].n).toBe(1);
    await expectLedgerMatchesMoney(s.companyId);
  });

  it('liquidação é idempotente: consultar de novo sem tempo novo não vende nada', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    const ref = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!.referencePrice;
    await grant(s.companyId, 'alimentos', 200);
    await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit: ref, quantityToShelf: 200 })
      .expect(201);
    await db.query("UPDATE retail_listings SET simulated_until = now() - interval '3 hours' WHERE company_id = $1", [s.companyId]);

    const first = await stores(s);
    const second = await stores(s);
    expect(second[0].listings[0].soldTotal).toBe(first[0].listings[0].soldTotal);
    expect(second[0].listings[0].revenueTotal).toBe(first[0].listings[0].revenueTotal);
  });

  it('prateleira vazia não vende e a demolição fica bloqueada enquanto houver estoque', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    const ref = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!.referencePrice;
    await grant(s.companyId, 'alimentos', 20);
    const l = await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit: ref, quantityToShelf: 20 })
      .expect(201);

    await http().post(`/api/companies/${s.companyId}/buildings/${loja}/demolish`).set(s.auth).expect(409);

    await http().post(`/api/companies/${s.companyId}/retail/listings/${l.body.id}/withdraw`).set(s.auth).send({ quantity: 20 }).expect(201);
    await http().post(`/api/companies/${s.companyId}/buildings/${loja}/demolish`).set(s.auth).expect(201);
  });

  it('dez retiradas simultâneas de 10 unidades numa prateleira de 50: exatamente 5 passam', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    const ref = (await demandOf(s)).find((x) => x.resourceSlug === 'alimentos')!.referencePrice;
    await grant(s.companyId, 'alimentos', 50);
    const l = await http()
      .post(`/api/companies/${s.companyId}/retail/listings`)
      .set(s.auth)
      .send({ buildingId: loja, resourceSlug: 'alimentos', pricePerUnit: ref, quantityToShelf: 50 })
      .expect(201);

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        http().post(`/api/companies/${s.companyId}/retail/listings/${l.body.id}/withdraw`).set(s.auth).send({ quantity: 10 }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 422)).toHaveLength(5);
    const shelf = await db.query<{ q: number }>('SELECT shelf_quantity AS q FROM retail_listings WHERE id = $1', [l.body.id]);
    expect(Number(shelf.rows[0].q)).toBe(0);
    expect(await inventory(s.companyId, 'alimentos')).toBe(50);
  });
});
