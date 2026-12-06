import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Executivos e overhead (e2e)', () => {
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

  /** Empresa nova com o caixa inicial do reino (5.000.000 centavos), sem fundos extras. */
  async function setup(): Promise<S> {
    const reg = await http()
      .post('/api/auth/register')
      .send({ email: `x${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Exec ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name }).expect(201);
    return { auth, companyId: comp.body.id as string };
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

  async function money(companyId: string): Promise<number> {
    return Number((await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [companyId])).rows[0].m);
  }

  async function map(s: S) {
    return (await http().get(`/api/companies/${s.companyId}/map`).set(s.auth).expect(200)).body;
  }

  async function typeId(slug: string): Promise<number> {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM building_types WHERE slug = $1', [slug]);
    return rows[0].id;
  }

  /** Constrói o prédio e conclui a obra sem esperar o tempo real. Devolve o id do prédio. */
  async function readyBuilding(s: S, slug: string): Promise<string> {
    const m = await map(s);
    const slot = m.slots.find((x: any) => x.building === null);
    await http()
      .post(`/api/companies/${s.companyId}/buildings`)
      .set(s.auth)
      .send({ landSlotId: slot.id, buildingTypeId: await typeId(slug) })
      .expect(201);
    await db.query(
      "UPDATE construction_jobs SET starts_at = now() - interval '2 seconds', ends_at = now() - interval '1 second' WHERE company_id = $1 AND status = 'ativo'",
      [s.companyId],
    );
    const after = await map(s);
    return after.slots.find((x: any) => x.id === slot.id).building.id;
  }

  async function overview(s: S) {
    return (await http().get(`/api/companies/${s.companyId}/executives`).set(s.auth).expect(200)).body;
  }

  /** Faz de conta que o tempo passou: prédios e contratos com `hours` de idade, overhead em dia. */
  async function ageCompany(companyId: string, hours: number) {
    await db.query(`UPDATE buildings SET ready_at = now() - make_interval(hours => $2) WHERE company_id = $1 AND ready_at IS NOT NULL`, [companyId, hours]);
    await db.query(`UPDATE companies SET overhead_settled_at = now() - make_interval(hours => $2) WHERE id = $1`, [companyId, hours]);
  }

  async function expectLedgerMatchesMoney(companyId: string) {
    const { rows } = await db.query<{ money: number; sum: number }>(
      `SELECT c.money_cents AS money, COALESCE((SELECT SUM(amount_cents) FROM transactions_ledger t WHERE t.company_id = c.id), 0)::bigint AS sum
         FROM companies c WHERE c.id = $1`,
      [companyId],
    );
    expect(Number(rows[0].money)).toBe(Number(rows[0].sum));
  }

  // ---------- testes ----------

  it('catálogo: três cargos, nenhum contratado, sem overhead no início', async () => {
    const s = await setup();
    const o = await overview(s);
    expect(o.roles.map((r: any) => r.slug)).toEqual(['diretor-operacoes', 'diretor-comercial', 'diretor-pesquisa']);
    expect(o.roles.every((r: any) => r.hired === false)).toBe(true);
    expect(o.overhead).toEqual({ perHourCents: 0, buildingsCharged: 0, arrearsCents: 0 });
  });

  it('contratar debita o custo pelo ledger; cargo repetido e caixa insuficiente não mudam nada', async () => {
    const s = await setup();
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-operacoes' }).expect(201);
    expect(await money(s.companyId)).toBe(5_000_000 - 3_000_000);

    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-operacoes' }).expect(409);
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-comercial' }).expect(422);
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'nao-existe' }).expect(404);

    expect(await money(s.companyId)).toBe(2_000_000);
    const ledger = await db.query("SELECT COUNT(*)::int AS n FROM transactions_ledger WHERE company_id = $1 AND kind = 'contratacao_executivo'", [s.companyId]);
    expect(ledger.rows[0].n).toBe(1);
    await expectLedgerMatchesMoney(s.companyId);
  });

  it('overhead: loja pronta cobra salário/hora pelo tempo desde que ficou pronta', async () => {
    const s = await setup();
    const loja = await readyBuilding(s, 'loja');
    expect(loja).toBeTruthy();
    const before = await money(s.companyId);
    await ageCompany(s.companyId, 10);

    const o = await overview(s);
    expect(o.overhead.buildingsCharged).toBe(1);
    expect(o.overhead.perHourCents).toBe(2000);
    expect(o.overhead.arrearsCents).toBe(0);
    expect(before - (await money(s.companyId))).toBe(20_000); // 10 h × 2000 centavos/h
    await expectLedgerMatchesMoney(s.companyId);
  });

  it('caixa insuficiente: o overhead paga o que dá, vira atraso e é quitado quando há caixa', async () => {
    const s = await setup();
    await readyBuilding(s, 'loja');
    // Loja custa 2.500.000: sobram 2.500.000. Em 2000 h a cobrança é 4.000.000.
    await ageCompany(s.companyId, 2000);

    let o = await overview(s);
    expect(await money(s.companyId)).toBe(0);
    expect(o.overhead.arrearsCents).toBe(4_000_000 - 2_500_000);

    await fund(s.companyId, 5_000_000);
    o = await overview(s);
    expect(o.overhead.arrearsCents).toBe(0);
    const left = await money(s.companyId);
    expect(left).toBeGreaterThanOrEqual(3_499_990);
    expect(left).toBeLessThanOrEqual(3_500_000);
    await expectLedgerMatchesMoney(s.companyId);
  });

  it('bônus de produção: o diretor de operações reduz o tempo de produção em 10%', async () => {
    const s = await setup();
    await readyBuilding(s, 'fazenda');
    const building = (await map(s)).slots.find((x: any) => x.building?.type?.slug === 'fazenda').building.id;
    const quote = async () =>
      (await http().get(`/api/companies/${s.companyId}/production/quote?buildingId=${building}&resourceSlug=sementes&quantity=100`).set(s.auth).expect(200)).body;

    const antes = await quote();
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-operacoes' }).expect(201);
    const depois = await quote();
    expect(depois.hours * 1.1).toBeCloseTo(antes.hours, 6);
    expect(depois.seconds).toBeLessThan(antes.seconds);
  });

  it('bônus de pesquisa: o diretor de P&D reduz a duração em 15%', async () => {
    const s = await setup();
    await fund(s.companyId, 10_000_000);
    await readyBuilding(s, 'laboratorio');
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-pesquisa' }).expect(201);

    const r = await http().post(`/api/companies/${s.companyId}/research`).set(s.auth).send({ projectSlug: 'controle-basico' }).expect(201);
    const restante = (Date.parse(r.body.endsAt) - Date.now()) / 1000;
    expect(restante).toBeGreaterThan(3050);
    expect(restante).toBeLessThanOrEqual(3060);
  });

  it('demitir encerra o salário daquele cargo e remove o bônus', async () => {
    const s = await setup();
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-operacoes' }).expect(201);
    let o = await overview(s);
    expect(o.overhead.perHourCents).toBe(2500);

    await http().delete(`/api/companies/${s.companyId}/executives/diretor-operacoes`).set(s.auth).expect(200);
    o = await overview(s);
    expect(o.roles.find((r: any) => r.slug === 'diretor-operacoes').hired).toBe(false);
    expect(o.overhead.perHourCents).toBe(0);
    await http().delete(`/api/companies/${s.companyId}/executives/diretor-operacoes`).set(s.auth).expect(404);
  });
});
