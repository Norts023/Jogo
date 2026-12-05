import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Pesquisa e qualidade (e2e)', () => {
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
      .send({ email: `q${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Qual ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name }).expect(201);
    const s = { auth, companyId: comp.body.id as string };
    await fund(s.companyId, 100_000_000);
    return s;
  }

  /** Crédito de caixa com lançamento no ledger (o invariante money = soma do ledger continua valendo). */
  async function fund(companyId: string, cents: number) {
    await db.query('UPDATE companies SET money_cents = money_cents + $2 WHERE id = $1', [companyId, cents]);
    await db.query(
      `INSERT INTO transactions_ledger (company_id, kind, amount_cents, balance_after_cents, metadata)
       SELECT id, 'teste_fundo', $2, money_cents, '{}' FROM companies WHERE id = $1`,
      [companyId, cents],
    );
  }

  async function grant(companyId: string, slug: string, qty: number, quality = 0) {
    await db.query(
      `INSERT INTO inventory (company_id, resource_id, quality, quantity)
       SELECT $1, id, $4, $3 FROM resources WHERE slug = $2
       ON CONFLICT (company_id, resource_id, quality) DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity`,
      [companyId, slug, qty, quality],
    );
  }

  async function inventory(companyId: string, slug: string, quality = 0): Promise<number> {
    const r = await db.query<{ q: number }>(
      `SELECT COALESCE((SELECT i.quantity FROM inventory i JOIN resources r ON r.id = i.resource_id
                         WHERE i.company_id = $1 AND r.slug = $2 AND i.quality = $3), 0)::bigint AS q`,
      [companyId, slug, quality],
    );
    return Number(r.rows[0].q);
  }

  async function typeSlugOf(resourceSlug: string): Promise<string> {
    const { rows } = await db.query<{ slug: string }>(
      'SELECT bt.slug FROM resources r JOIN building_types bt ON bt.id = r.building_type_id WHERE r.slug = $1',
      [resourceSlug],
    );
    return rows[0].slug;
  }

  async function map(s: S) {
    return (await http().get(`/api/companies/${s.companyId}/map`).set(s.auth).expect(200)).body;
  }

  async function typeId(slug: string): Promise<number> {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM building_types WHERE slug = $1', [slug]);
    return rows[0].id;
  }

  /** Constrói o prédio e conclui a obra sem esperar o tempo real. */
  async function readyBuilding(s: S, slug: string): Promise<string> {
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

  async function overview(s: S) {
    return (await http().get(`/api/companies/${s.companyId}/research`).set(s.auth).expect(200)).body;
  }

  /** Conclui a pesquisa ativa sem esperar o tempo real. */
  async function finishResearch(s: S) {
    await db.query("UPDATE company_research SET starts_at = now() - interval '2 seconds', ends_at = now() - interval '1 second' WHERE company_id = $1 AND status = 'ativo'", [s.companyId]);
    await overview(s); // qualquer leitura liquida
  }

  // ---------- testes ----------

  it('catálogo: começa sem laboratório, Q0, e só o primeiro projeto aparece como disponível', async () => {
    const s = await setup();
    const o = await overview(s);
    expect(o.maxQuality).toBe(0);
    expect(o.labLevel).toBe(0);
    expect(o.projects.map((p: any) => p.slug)).toEqual(['controle-basico', 'controle-avancado', 'certificacao', 'padrao-premium']);
    expect(o.projects[0]).toMatchObject({ status: 'bloqueado', reason: 'Laboratório precisa estar no nível 1' });
    expect(o.projects[1].status).toBe('bloqueado');
  });

  it('sem laboratório pronto, a pesquisa é recusada e o caixa não muda', async () => {
    const s = await setup();
    const before = await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [s.companyId]);
    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(422);
    const after = await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [s.companyId]);
    expect(after.rows[0].m).toBe(before.rows[0].m);
  });

  it('pré-requisito não concluído bloqueia o projeto seguinte', async () => {
    const s = await setup();
    await readyBuilding(s, 'laboratorio');
    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-avancado' }).expect(422);
  });

  it('inicia pesquisa: debita o custo pelo ledger, mostra em andamento e bloqueia uma segunda', async () => {
    const s = await setup();
    await readyBuilding(s, 'laboratorio');
    const before = (await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [s.companyId])).rows[0].m;

    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(201);
    const after = (await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [s.companyId])).rows[0].m;
    expect(before - after).toBe(2_000_000);

    const o = await overview(s);
    expect(o.active.slug).toBe('controle-basico');
    expect(o.projects[0].status).toBe('ativo');

    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(409);
    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-avancado' }).expect(422);

    const ledger = await db.query("SELECT COUNT(*)::int AS n FROM transactions_ledger WHERE company_id = $1 AND kind = 'pesquisa'", [s.companyId]);
    expect(ledger.rows[0].n).toBe(1);
  });

  it('ao vencer, a pesquisa conclui e libera o limite de qualidade', async () => {
    const s = await setup();
    await readyBuilding(s, 'laboratorio');
    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(201);
    await finishResearch(s);
    const o = await overview(s);
    expect(o.maxQuality).toBe(3);
    expect(o.active).toBeNull();
    expect(o.projects[0].status).toBe('concluido');
    expect(o.projects[1].status).not.toBe('concluido');
  });

  it('produção acima do limite é recusada; dentro do limite soma a sobretaxa e credita o estoque em Q3', async () => {
    const s = await setup();
    await readyBuilding(s, 'laboratorio');
    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(201);
    await finishResearch(s);

    const producer = await typeSlugOf('alimentos');
    const building = await readyBuilding(s, producer);
    const base = `/api/companies/${s.companyId}/production/quote`;
    const q4 = await http().get(`${base}?buildingId=${building}&resourceSlug=alimentos&quantity=10&quality=4`).set(s.auth);
    expect(q4.status).toBe(422);

    const q0 = (await http().get(`${base}?buildingId=${building}&resourceSlug=alimentos&quantity=10&quality=0`).set(s.auth).expect(200)).body;
    const q3 = (await http().get(`${base}?buildingId=${building}&resourceSlug=alimentos&quantity=10&quality=3`).set(s.auth).expect(200)).body;
    const subtotal = q0.salaryCents + q0.inputCostCents;
    expect(q0.qualityCents).toBe(0);
    expect(q3.qualityCents).toBe(Math.round((subtotal * 3 * 1000) / 10000));
    expect(q3.totalCents).toBe(subtotal + q3.qualityCents);

    // Garante os insumos Q0 exigidos e produz em Q3.
    for (const sh of q3.shortages) await grant(s.companyId, sh.slug, sh.missing);
    await http()
      .post(`/api/companies/${s.companyId}/production`)
      .set(s.auth)
      .send({ buildingId: building, resourceSlug: 'alimentos', quantity: 10, quality: 3 })
      .expect(201);
    await db.query("UPDATE production_jobs SET starts_at = now() - interval '2 seconds', ends_at = now() - interval '1 second' WHERE company_id = $1 AND status = 'ativo'", [s.companyId]);
    await overview(s);
    expect(await inventory(s.companyId, 'alimentos', 3)).toBe(10);
    expect(await inventory(s.companyId, 'alimentos', 0)).toBe(0);
  });

  it('venda no mercado: acima do limite é recusada; dentro do limite a faixa de preço sobe com a qualidade', async () => {
    const s = await setup();
    await readyBuilding(s, 'laboratorio');
    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(201);
    await finishResearch(s);

    const ref = (await db.query<{ p: number }>("SELECT reference_price_cents AS p FROM resources WHERE slug = 'alimentos'")).rows[0].p;
    await grant(s.companyId, 'alimentos', 20, 3);
    await grant(s.companyId, 'transporte', 5);

    const sell = (quality: number, pricePerUnit: number) =>
      http()
        .post(`/api/companies/${s.companyId}/market/orders`)
        .set(s.auth)
        .send({ resourceSlug: 'alimentos', quality, pricePerUnit, quantity: 10 });

    await sell(4, ref).expect(422);
    // Referência de Q3 = referência Q0 × 1,30. A faixa vai de 10% a 1000% dessa referência.
    const premiumRef = Math.round((ref * 13000) / 10000);
    await sell(3, premiumRef * 20).expect(422); // acima de 1000% da referência de Q3
    await sell(3, premiumRef).expect(201);
    expect(await inventory(s.companyId, 'alimentos', 3)).toBe(10);
    expect(await inventory(s.companyId, 'transporte', 0)).toBe(4);
  });

  it('a qualidade máxima do mercado acompanha a pesquisa concluída, sem vazar para outra empresa', async () => {
    const s = await setup();
    const outra = await setup();
    await readyBuilding(s, 'laboratorio');
    await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(201);
    await finishResearch(s);
    expect((await overview(s)).maxQuality).toBe(3);
    expect((await overview(outra)).maxQuality).toBe(0);
  });
});
