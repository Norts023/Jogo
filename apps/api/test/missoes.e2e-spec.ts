import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Missões (e2e)', () => {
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
      .send({ email: `m${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Miss ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name }).expect(201);
    return { auth, companyId: comp.body.id as string };
  }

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

  async function typeId(slug: string): Promise<number> {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM building_types WHERE slug = $1', [slug]);
    return rows[0].id;
  }

  async function build(s: S, slug: string) {
    const m = (await http().get(`/api/companies/${s.companyId}/map`).set(s.auth).expect(200)).body;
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
  }

  async function missions(s: S) {
    return (await http().get(`/api/companies/${s.companyId}/missions`).set(s.auth).expect(200)).body as Array<{
      slug: string;
      status: string;
      progress: number;
      target: number;
      rewardCents: number;
    }>;
  }

  const find = (list: any[], slug: string) => list.find((m) => m.slug === slug);

  it('catálogo: seis missões disponíveis, sem progresso', async () => {
    const s = await setup();
    const list = await missions(s);
    expect(list).toHaveLength(6);
    expect(list.every((m) => m.status === 'disponivel' && m.progress === 0)).toBe(true);
  });

  it('aceitar uma vez; aceitar de novo é recusado', async () => {
    const s = await setup();
    await http().post(`/api/companies/${s.companyId}/missions/primeira-fazenda/accept`).set(s.auth).expect(201);
    await http().post(`/api/companies/${s.companyId}/missions/primeira-fazenda/accept`).set(s.auth).expect(409);
    expect(find(await missions(s), 'primeira-fazenda').status).toBe('aceita');
  });

  it('resgatar antes da meta é recusado; depois de construir a fazenda, paga a recompensa uma vez', async () => {
    const s = await setup();
    await http().post(`/api/companies/${s.companyId}/missions/primeira-fazenda/accept`).set(s.auth).expect(201);
    await http().post(`/api/companies/${s.companyId}/missions/primeira-fazenda/claim`).set(s.auth).expect(422);

    await build(s, 'fazenda');
    expect(find(await missions(s), 'primeira-fazenda')).toMatchObject({ status: 'concluida', progress: 1 });

    const antes = await money(s.companyId);
    const r = await http().post(`/api/companies/${s.companyId}/missions/primeira-fazenda/claim`).set(s.auth).expect(201);
    expect(r.body.rewardCents).toBe(500_000);
    expect(await money(s.companyId)).toBe(antes + 500_000);
    expect(find(await missions(s), 'primeira-fazenda').status).toBe('recebida');

    await http().post(`/api/companies/${s.companyId}/missions/primeira-fazenda/claim`).set(s.auth).expect(409);
    const ledger = await db.query("SELECT COUNT(*)::int AS n FROM transactions_ledger WHERE company_id = $1 AND kind = 'recompensa_missao'", [s.companyId]);
    expect(ledger.rows[0].n).toBe(1);
  });

  it('construção anterior à aceitação não conta para a missão', async () => {
    const s = await setup();
    await build(s, 'fazenda');
    await http().post(`/api/companies/${s.companyId}/missions/primeira-fazenda/accept`).set(s.auth).expect(201);
    expect(find(await missions(s), 'primeira-fazenda')).toMatchObject({ status: 'aceita', progress: 0 });
  });

  it('meta de caixa acompanha o saldo atual', async () => {
    const s = await setup();
    await http().post(`/api/companies/${s.companyId}/missions/caixa-de-guerra/accept`).set(s.auth).expect(201);
    expect(find(await missions(s), 'caixa-de-guerra').status).toBe('aceita');
    await fund(s.companyId, 10_000_000);
    expect(find(await missions(s), 'caixa-de-guerra').status).toBe('concluida');
    await http().post(`/api/companies/${s.companyId}/missions/caixa-de-guerra/claim`).set(s.auth).expect(201);
  });
});
