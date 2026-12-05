import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Terrenos e construção (e2e)', () => {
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
    // realms é seed da migration e não é tocada; users cascateia empresas, terrenos, prédios, estoque e ledger.
    await db.query('TRUNCATE users CASCADE');
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function setup(realmSlug = 'iniciante') {
    const reg = await http()
      .post('/api/auth/register')
      .send({ email: `u${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Emp ${Math.random().toString(36).slice(2, 10)}`; // nome único por reino
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug, name }).expect(201);
    return { auth, companyId: comp.body.id as string, userId: reg.body.user.id as string };
  }

  async function map(s: { auth: Record<string, string>; companyId: string }) {
    return (await http().get(`/api/companies/${s.companyId}/map`).set(s.auth).expect(200)).body;
  }

  async function typeId(slug: string): Promise<number> {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM building_types WHERE slug = $1', [slug]);
    return rows[0].id;
  }

  /** Propriedade central: o caixa é igual à soma do ledger (nada criado ou perdido). */
  async function expectLedgerBalances(companyId: string) {
    const r = await db.query<{ money_cents: number; sum: number }>(
      `SELECT c.money_cents, COALESCE((SELECT sum(amount_cents) FROM transactions_ledger l WHERE l.company_id = c.id), 0)::bigint AS sum
         FROM companies c WHERE c.id = $1`,
      [companyId],
    );
    expect(Number(r.rows[0].sum)).toBe(r.rows[0].money_cents);
  }

  async function materials(companyId: string) {
    const r = await db.query<{ slug: string; quantity: number }>(
      `SELECT r.slug, i.quantity FROM inventory i JOIN resources r ON r.id = i.resource_id
        WHERE i.company_id = $1 ORDER BY r.slug`,
      [companyId],
    );
    return Object.fromEntries(r.rows.map((x) => [x.slug, Number(x.quantity)]));
  }

  /** Ajusta o caixa para `target` registrando o ajuste no ledger (mantém a invariante). */
  async function setMoney(companyId: string, target: number) {
    const cur = await money(companyId);
    const delta = target - cur;
    await db.query('UPDATE companies SET money_cents = $2 WHERE id = $1', [companyId, target]);
    await db.query(
      "INSERT INTO transactions_ledger (company_id, kind, amount_cents, balance_after_cents) VALUES ($1, 'ajuste_teste', $2, $3)",
      [companyId, delta, target],
    );
  }

  async function money(companyId: string): Promise<number> {
    return (await db.query<{ money_cents: number }>('SELECT money_cents FROM companies WHERE id = $1', [companyId])).rows[0].money_cents;
  }

  /** Simula o passar do tempo: vence todas as obras da empresa. */
  async function finishAllJobs(companyId: string) {
    await db.query(
      "UPDATE construction_jobs SET ends_at = now() - interval '1 second', starts_at = now() - interval '2 seconds' WHERE company_id = $1 AND status = 'ativo'",
      [companyId],
    );
  }

  describe('início da empresa', () => {
    it('ganha 4 terrenos e o kit inicial de materiais', async () => {
      const s = await setup();
      const m = await map(s);
      expect(m.slots).toHaveLength(4);
      expect(m.slots.every((x: any) => x.building === null)).toBe(true);
      expect(m.inventory).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ slug: 'tijolos', quantity: 200 }),
          expect.objectContaining({ slug: 'tabuas', quantity: 200 }),
          expect.objectContaining({ slug: 'concreto', quantity: 100 }),
        ]),
      );
      expect(m.landPurchase).toMatchObject({ owned: 4, max: 4, nextPrice: null });
    });

    it('catálogo traz os tipos de prédio com custo e tempo', async () => {
      const res = await http().get('/api/building-types').set((await setup()).auth).expect(200);
      expect(res.body).toHaveLength(8);
      const fabrica = res.body.find((t: any) => t.slug === 'fabrica');
      expect(fabrica.buildCost).toEqual({ money: 5000000, tijolos: 60, tabuas: 40, concreto: 50, seconds: 2700 });
    });
  });

  describe('construir', () => {
    it('debita caixa e materiais, cria obra em andamento e registra no ledger', async () => {
      const s = await setup();
      const slot = (await map(s)).slots[0];
      await http()
        .post(`/api/companies/${s.companyId}/buildings`)
        .set(s.auth)
        .send({ landSlotId: slot.id, buildingTypeId: await typeId('loja') })
        .expect(201);

      const m = await map(s);
      expect(m.company.money).toBe(5000000 - 2500000);
      expect(m.slots[0].building).toMatchObject({ level: 0, status: 'construindo', type: { slug: 'loja' } });
      expect(m.slots[0].building.job).toMatchObject({ kind: 'construcao', toLevel: 1 });
      expect(await materials(s.companyId)).toEqual({ concreto: 90, tabuas: 170, tijolos: 170 });
      await expectLedgerBalances(s.companyId);
    });

    it('materiais insuficientes: 422, nada é debitado e nenhuma obra é criada', async () => {
      const s = await setup();
      // Loja precisa de 30 tábuas; zera o estoque de tábuas.
      await db.query("UPDATE inventory SET quantity = 5 WHERE company_id = $1 AND resource_id = (SELECT id FROM resources WHERE slug = 'tabuas')", [s.companyId]);
      const before = { money: await money(s.companyId), mats: await materials(s.companyId) };
      const slot = (await map(s)).slots[0];
      const res = await http()
        .post(`/api/companies/${s.companyId}/buildings`)
        .set(s.auth)
        .send({ landSlotId: slot.id, buildingTypeId: await typeId('loja') })
        .expect(422);
      expect(res.body.message).toContain('tabuas');
      expect(await money(s.companyId)).toBe(before.money);
      expect(await materials(s.companyId)).toEqual(before.mats);
      const obras = await db.query('SELECT count(*)::int AS n FROM buildings');
      expect(obras.rows[0].n).toBe(0);
    });

    it('caixa insuficiente: 422 e rollback completo', async () => {
      const s = await setup();
      await setMoney(s.companyId, 100);
      const slot = (await map(s)).slots[0];
      await http()
        .post(`/api/companies/${s.companyId}/buildings`)
        .set(s.auth)
        .send({ landSlotId: slot.id, buildingTypeId: await typeId('loja') })
        .expect(422);
      expect(await materials(s.companyId)).toMatchObject({ tijolos: 200, tabuas: 200, concreto: 100 });
    });

    it('terreno ocupado: 409; terreno de outra empresa: 404', async () => {
      const a = await setup();
      const b = await setup();
      const slotA = (await map(a)).slots[0];
      await http().post(`/api/companies/${a.companyId}/buildings`).set(a.auth).send({ landSlotId: slotA.id, buildingTypeId: await typeId('poco') }).expect(201);
      await http().post(`/api/companies/${a.companyId}/buildings`).set(a.auth).send({ landSlotId: slotA.id, buildingTypeId: await typeId('poco') }).expect(409);
      // A empresa B tenta usar o terreno da A através da própria URL
      await http().post(`/api/companies/${b.companyId}/buildings`).set(b.auth).send({ landSlotId: slotA.id, buildingTypeId: await typeId('poco') }).expect(404);
      // A tentando construir na empresa de B
      await http().post(`/api/companies/${b.companyId}/buildings`).set(a.auth).send({ landSlotId: (await map(b)).slots[0].id, buildingTypeId: await typeId('poco') }).expect(404);
    });

    it('obra termina por timestamp: sem job agendado, o estado é resolvido ao consultar', async () => {
      const s = await setup();
      const slot = (await map(s)).slots[0];
      await http().post(`/api/companies/${s.companyId}/buildings`).set(s.auth).send({ landSlotId: slot.id, buildingTypeId: await typeId('loja') }).expect(201);
      await finishAllJobs(s.companyId);
      const m = await map(s);
      expect(m.slots[0].building).toMatchObject({ level: 1, status: 'pronto', job: null });
      // idempotente: consultar de novo não muda nada
      const again = await map(s);
      expect(again.slots[0].building.level).toBe(1);
      await expectLedgerBalances(s.companyId);
    });
  });

  describe('upgrade e demolição', () => {
    async function readyBuilding(s: { auth: Record<string, string>; companyId: string }, slug = 'fabrica') {
      const slot = (await map(s)).slots[0];
      await http().post(`/api/companies/${s.companyId}/buildings`).set(s.auth).send({ landSlotId: slot.id, buildingTypeId: await typeId(slug) }).expect(201);
      await finishAllJobs(s.companyId);
      const m = await map(s);
      return m.slots[0].building.id as string;
    }

    it('upgrade só com prédio pronto e sem obra ativa; custo escala com o nível', async () => {
      const s = await setup('avancado'); // capital 2.000.000: não cobre fábrica; ajusta caixa
      await setMoney(s.companyId, 50000000);
      const slot = (await map(s)).slots[0];
      await db.query('UPDATE inventory SET quantity = quantity + 1000 WHERE company_id = $1', [s.companyId]); // materiais p/ 2 upgrades de fábrica
      await http().post(`/api/companies/${s.companyId}/buildings`).set(s.auth).send({ landSlotId: slot.id, buildingTypeId: await typeId('fabrica') }).expect(201);
      const id = (await map(s)).slots[0].building.id;
      await http().post(`/api/companies/${s.companyId}/buildings/${id}/upgrade`).set(s.auth).expect(409); // ainda construindo

      await finishAllJobs(s.companyId);
      const before = await money(s.companyId);
      await http().post(`/api/companies/${s.companyId}/buildings/${id}/upgrade`).set(s.auth).expect(201);
      expect(before - (await money(s.companyId))).toBe(5000000); // 1 -> 2 custa 1x base
      await http().post(`/api/companies/${s.companyId}/buildings/${id}/upgrade`).set(s.auth).expect(409); // obra ativa

      await finishAllJobs(s.companyId);
      expect((await map(s)).slots[0].building.level).toBe(2);
      const before2 = await money(s.companyId);
      await http().post(`/api/companies/${s.companyId}/buildings/${id}/upgrade`).set(s.auth).expect(201);
      expect(before2 - (await money(s.companyId))).toBe(10000000); // 2 -> 3 custa 2x base
      await expectLedgerBalances(s.companyId);
    });

    it('upgrade respeita o nível máximo do prédio', async () => {
      const s = await setup();
      await setMoney(s.companyId, 500000000);
      const id = await readyBuilding(s, 'loja');
      await db.query('UPDATE buildings SET level = 10 WHERE id = $1', [id]);
      await http().post(`/api/companies/${s.companyId}/buildings/${id}/upgrade`).set(s.auth).expect(422);
    });

    it('demolir com obra ativa é recusado; depois devolve 50% do investido e libera o terreno', async () => {
      const s = await setup();
      const slot = (await map(s)).slots[0];
      await http().post(`/api/companies/${s.companyId}/buildings`).set(s.auth).send({ landSlotId: slot.id, buildingTypeId: await typeId('fabrica') }).expect(201);
      const id = (await map(s)).slots[0].building.id;
      await http().post(`/api/companies/${s.companyId}/buildings/${id}/demolish`).set(s.auth).expect(409);

      await finishAllJobs(s.companyId);
      const before = await money(s.companyId);
      const res = await http().post(`/api/companies/${s.companyId}/buildings/${id}/demolish`).set(s.auth).expect(201);
      expect(res.body.refund).toBe(2500000);
      expect(await money(s.companyId)).toBe(before + 2500000);
      const m = await map(s);
      expect(m.slots[0].building).toBeNull();
      await expectLedgerBalances(s.companyId);
    });
  });

  describe('terrenos extras', () => {
    it('sem nível suficiente não compra terreno (422)', async () => {
      const s = await setup();
      await http().post(`/api/companies/${s.companyId}/land-slots`).set(s.auth).expect(422);
    });

    it('com nível 2 compra o 5º terreno pelo preço base e o 6º sai mais caro', async () => {
      const s = await setup();
      await db.query('UPDATE companies SET company_level = 2 WHERE id = $1', [s.companyId]);
      await setMoney(s.companyId, 10000000);
      const first = await http().post(`/api/companies/${s.companyId}/land-slots`).set(s.auth).expect(201);
      expect(first.body).toMatchObject({ slotNumber: 5, pricePaid: 1000000 });
      const second = await http().post(`/api/companies/${s.companyId}/land-slots`).set(s.auth).expect(201);
      expect(second.body).toMatchObject({ slotNumber: 6, pricePaid: 1500000 });
      expect((await map(s)).landPurchase).toMatchObject({ owned: 6, max: 6, nextPrice: null });
      await expectLedgerBalances(s.companyId);
    });
  });

  describe('concorrência', () => {
    it('duas construções caras ao mesmo tempo com caixa para só uma: exatamente 1 passa e o caixa nunca fica negativo', async () => {
      const s = await setup();
      await setMoney(s.companyId, 5000000); // = custo da fábrica
      const m = await map(s);
      const fabrica = await typeId('fabrica');
      const results = await Promise.all(
        [m.slots[0], m.slots[1]].map((slot) =>
          http().post(`/api/companies/${s.companyId}/buildings`).set(s.auth).send({ landSlotId: slot.id, buildingTypeId: fabrica }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      expect(await money(s.companyId)).toBe(0);
      expect(await materials(s.companyId)).toMatchObject({ tijolos: 140, tabuas: 160, concreto: 50 });
      await expectLedgerBalances(s.companyId);
    });

    it('10 upgrades simultâneos em prédios diferentes não estouram materiais nem caixa', async () => {
      const s = await setup();
      // Materiais suficientes para 2 obras de loja (tábuas = 30 cada) e 2 upgrades de 1->2 (30 cada): 4 operações x 30 = 120 ≤ 200
      await setMoney(s.companyId, 100000000);
      const slots = (await map(s)).slots;
      for (const slot of slots.slice(0, 2)) {
        await http().post(`/api/companies/${s.companyId}/buildings`).set(s.auth).send({ landSlotId: slot.id, buildingTypeId: await typeId('loja') }).expect(201);
      }
      await finishAllJobs(s.companyId);
      const ids = (await map(s)).slots.slice(0, 2).map((x: any) => x.building.id);
      const attempts = Array.from({ length: 10 }, (_, i) => ids[i % 2]);
      const results = await Promise.all(
        attempts.map((id) => http().post(`/api/companies/${s.companyId}/buildings/${id}/upgrade`).set(s.auth)),
      );
      // Só 1 upgrade por prédio pode ter sucesso (o outro encontra obra ativa)
      expect(results.filter((r) => r.status === 201)).toHaveLength(2);
      expect(results.filter((r) => r.status === 409)).toHaveLength(8);
      const mats = await materials(s.companyId);
      expect(Object.values(mats).every((q) => q >= 0)).toBe(true);
      await expectLedgerBalances(s.companyId);
    });
  });
});
