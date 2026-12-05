import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Produção (e2e)', () => {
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
      .send({ email: `p${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Prod ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name }).expect(201);
    const s = { auth, companyId: comp.body.id as string };
    await setMoney(s.companyId, 100_000_000);
    return s;
  }

  async function map(s: S) {
    return (await http().get(`/api/companies/${s.companyId}/map`).set(s.auth).expect(200)).body;
  }

  async function typeId(slug: string): Promise<number> {
    return (await db.query<{ id: number }>('SELECT id FROM building_types WHERE slug = $1', [slug])).rows[0].id;
  }

  /** Constrói e já conclui (simula o tempo passando) um prédio no primeiro terreno livre. */
  async function readyBuilding(s: S, slug: string): Promise<string> {
    const m = await map(s);
    const slot = m.slots.find((x: any) => x.building === null);
    await http()
      .post(`/api/companies/${s.companyId}/buildings`)
      .set(s.auth)
      .send({ landSlotId: slot.id, buildingTypeId: await typeId(slug) })
      .expect(201);
    await db.query("UPDATE construction_jobs SET ends_at = now() - interval '1 second', starts_at = now() - interval '2 seconds' WHERE company_id = $1 AND status = 'ativo'", [s.companyId]);
    const after = await map(s);
    // Pelo terreno recém-usado (não pelo tipo: poderia devolver um prédio antigo do mesmo tipo)
    return after.slots.find((x: any) => x.id === slot.id).building.id;
  }

  /** Concede estoque para testes (sem passar pelo ledger de dinheiro). */
  async function grant(companyId: string, slug: string, qty: number) {
    await db.query(
      `INSERT INTO inventory (company_id, resource_id, quality, quantity)
       SELECT $1, id, 0, $3 FROM resources WHERE slug = $2
       ON CONFLICT (company_id, resource_id, quality) DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity`,
      [companyId, slug, qty],
    );
  }

  async function stock(companyId: string, slug: string): Promise<number> {
    const r = await db.query<{ quantity: number }>(
      `SELECT COALESCE((SELECT quantity FROM inventory i JOIN resources r ON r.id = i.resource_id
                         WHERE i.company_id = $1 AND r.slug = $2 AND i.quality = 0), 0)::bigint AS quantity`,
      [companyId, slug],
    );
    return Number(r.rows[0].quantity);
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

  /** Simula o tempo passando: vence todas as produções da empresa. */
  async function finishProduction(companyId: string) {
    await db.query(
      "UPDATE production_jobs SET ends_at = now() - interval '1 second', starts_at = now() - interval '2 seconds' WHERE company_id = $1 AND status = 'ativo'",
      [companyId],
    );
  }

  const quote = (s: S, buildingId: string, resourceSlug: string, quantity: number, extra = '') =>
    http().get(`/api/companies/${s.companyId}/production/quote?buildingId=${buildingId}&resourceSlug=${resourceSlug}&quantity=${quantity}${extra}`).set(s.auth);

  const start = (s: S, buildingId: string, resourceSlug: string, quantity: number, quality?: number) =>
    http()
      .post(`/api/companies/${s.companyId}/production`)
      .set(s.auth)
      .send({ buildingId, resourceSlug, quantity, ...(quality === undefined ? {} : { quality }) });

  describe('catálogo', () => {
    it('lista os recursos com produtor, taxa, preço e receita', async () => {
      const res = await http().get('/api/resources').set((await setup()).auth).expect(200);
      expect(res.body).toHaveLength(15); // 14 de produção + transporte (mercado)
      const sementes = res.body.find((r: any) => r.slug === 'sementes');
      expect(sementes.producer.slug).toBe('fazenda');
      expect(sementes.inputs.map((i: any) => i.slug).sort()).toEqual(['agua', 'energia']);
      expect(res.body.find((r: any) => r.slug === 'agua').inputs).toEqual([]);
    });
  });

  describe('iniciar produção', () => {
    it('poço produz água: debita salário, ocupa o prédio e entrega o estoque no vencimento', async () => {
      const s = await setup();
      const poco = await readyBuilding(s, 'poco');
      const before = await money(s.companyId);

      const q = await quote(s, poco, 'agua', 1200);
      expect(q.body).toMatchObject({ hours: 10, seconds: 36000, salaryCents: 12000, totalCents: 12000, canStart: true });

      await start(s, poco, 'agua', 1200).expect(201);
      expect(before - (await money(s.companyId))).toBe(12000);
      expect((await map(s)).slots.find((x: any) => x.building?.id === poco).building.production).toMatchObject({
        resourceSlug: 'agua',
        quantity: 1200,
      });
      expect(await stock(s.companyId, 'agua')).toBe(0);

      await finishProduction(s.companyId);
      await map(s);
      expect(await stock(s.companyId, 'agua')).toBe(1200);
      const ledger = await db.query("SELECT amount_cents FROM transactions_ledger WHERE kind = 'producao'");
      expect(ledger.rows).toEqual([{ amount_cents: -12000 }]);
      await expectLedgerBalances(s.companyId);
    });

    it('prédio não produz recurso de outro tipo (422)', async () => {
      const s = await setup();
      const poco = await readyBuilding(s, 'poco');
      await start(s, poco, 'tijolos', 10).expect(422);
      await quote(s, poco, 'tijolos', 10).expect(422);
    });

    it('insumos insuficientes: 422 listando o que falta; nada é debitado', async () => {
      const s = await setup();
      const fazenda = await readyBuilding(s, 'fazenda');
      await grant(s.companyId, 'agua', 50); // falta água e energia
      const before = { money: await money(s.companyId), agua: await stock(s.companyId, 'agua') };

      const res = await start(s, fazenda, 'sementes', 100).expect(422);
      expect(res.body.message).toContain('agua');
      expect(await money(s.companyId)).toBe(before.money);
      expect(await stock(s.companyId, 'agua')).toBe(before.agua);
      const jobs = await db.query('SELECT count(*)::int AS n FROM production_jobs');
      expect(jobs.rows[0].n).toBe(0);
    });

    it('com insumos: consome a receita (1 água + 1 energia por unidade) e cobra salário + insumos', async () => {
      const s = await setup();
      const fazenda = await readyBuilding(s, 'fazenda');
      await grant(s.companyId, 'agua', 100);
      await grant(s.companyId, 'energia', 100);
      const before = await money(s.companyId);

      const q = await quote(s, fazenda, 'sementes', 100);
      // fazenda: 100 un/h × nível 1 → 1h; salário 1500/h; insumos 100×10 + 100×20 = 3000
      expect(q.body).toMatchObject({ hours: 1, salaryCents: 1500, inputCostCents: 3000, totalCents: 4500, canStart: true });

      await start(s, fazenda, 'sementes', 100).expect(201);
      expect(await stock(s.companyId, 'agua')).toBe(0);
      expect(await stock(s.companyId, 'energia')).toBe(0);
      expect(before - (await money(s.companyId))).toBe(4500);
      await expectLedgerBalances(s.companyId);
    });

    it('um prédio produz uma coisa por vez (409) e não pode ser melhorado durante a produção (409)', async () => {
      const s = await setup();
      const poco = await readyBuilding(s, 'poco');
      await start(s, poco, 'agua', 500).expect(201);
      await start(s, poco, 'agua', 500).expect(409);
      await http().post(`/api/companies/${s.companyId}/buildings/${poco}/upgrade`).set(s.auth).expect(409);
      await http().post(`/api/companies/${s.companyId}/buildings/${poco}/demolish`).set(s.auth).expect(409);
    });

    it('prédio em construção não produz (409)', async () => {
      const s = await setup();
      const m = await map(s);
      await http()
        .post(`/api/companies/${s.companyId}/buildings`)
        .set(s.auth)
        .send({ landSlotId: m.slots[0].id, buildingTypeId: await typeId('poco') })
        .expect(201);
      const id = (await map(s)).slots[0].building.id;
      await start(s, id, 'agua', 10).expect(409);
    });

    it('qualidade acima da pesquisa (Q0 até a fase 6) é recusada, e lote acima do máximo também', async () => {
      const s = await setup();
      const poco = await readyBuilding(s, 'poco');
      await start(s, poco, 'agua', 10, 3).expect(422);
      await start(s, poco, 'agua', 100001).expect(422);
      await start(s, poco, 'agua', 0).expect(400);
    });

    it('abundância: mina com metade da jazida leva o dobro do tempo', async () => {
      const s = await setup();
      const mina = await readyBuilding(s, 'mina');
      const full = await quote(s, mina, 'argila', 80);
      await db.query('UPDATE buildings SET abundance = 50 WHERE id = $1', [mina]);
      const half = await quote(s, mina, 'argila', 80);
      expect(half.body.hours).toBeCloseTo(full.body.hours * 2, 6);
    });

    it('jazida esgotada não produz (422)', async () => {
      const s = await setup();
      const poco = await readyBuilding(s, 'poco');
      await db.query('UPDATE buildings SET abundance = 0 WHERE id = $1', [poco]);
      await start(s, poco, 'agua', 10).expect(422);
    });

    it('abundância decai 0,2 ponto por dia ao longo do tempo (liquidação preguiçosa)', async () => {
      const s = await setup();
      const mina = await readyBuilding(s, 'mina');
      await db.query("UPDATE buildings SET abundance_updated_at = now() - interval '10 days' WHERE id = $1", [mina]);
      const m = await map(s);
      const b = m.slots.find((x: any) => x.building?.id === mina).building;
      expect(b.abundance).toBeCloseTo(98, 1);
      // Prédio sem abundância não decai
      const poco = await readyBuilding(s, 'poco');
      await db.query("UPDATE buildings SET abundance_updated_at = now() - interval '10 days' WHERE id = $1", [poco]);
      const m2 = await map(s);
      const p = m2.slots.find((x: any) => x.building?.id === poco).building;
      expect(p.abundance).toBeCloseTo(98, 1);
    });

    it('concorrência: duas produções simultâneas no mesmo prédio: 1 passa, 1 é recusada, e o custo sai uma única vez', async () => {
      const s = await setup();
      const fazenda = await readyBuilding(s, 'fazenda');
      await grant(s.companyId, 'agua', 100);
      await grant(s.companyId, 'energia', 100);
      const before = await money(s.companyId);

      const results = await Promise.all([start(s, fazenda, 'sementes', 100), start(s, fazenda, 'sementes', 100)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(before - (await money(s.companyId))).toBe(4500);
      expect(await stock(s.companyId, 'agua')).toBe(0);
      await expectLedgerBalances(s.companyId);
    });

    it('concorrência: duas produções em prédios diferentes compartilhando insumos não estouram o estoque', async () => {
      const s = await setup();
      const f1 = await readyBuilding(s, 'fazenda');
      const f2 = await readyBuilding(s, 'fazenda');
      await grant(s.companyId, 'agua', 100); // só dá para 1 lote de 100
      await grant(s.companyId, 'energia', 100);

      const results = await Promise.all([start(s, f1, 'sementes', 100), start(s, f2, 'sementes', 100)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      expect(await stock(s.companyId, 'agua')).toBe(0);
      expect(await stock(s.companyId, 'energia')).toBe(0);
      await expectLedgerBalances(s.companyId);
    });

    it('liquidação é idempotente: consultar várias vezes não duplica o produto', async () => {
      const s = await setup();
      const poco = await readyBuilding(s, 'poco');
      await start(s, poco, 'agua', 300).expect(201);
      await finishProduction(s.companyId);
      await map(s);
      await map(s);
      await map(s);
      expect(await stock(s.companyId, 'agua')).toBe(300);
    });
  });
});
