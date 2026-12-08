import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Finanças (e2e)', () => {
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

  /** Empresa nova com o caixa inicial do reino (5.000.000 centavos). */
  async function setup(): Promise<S> {
    const reg = await http()
      .post('/api/auth/register')
      .send({ email: `f${Math.random().toString(36).slice(2)}@example.com`, password: 'senha-forte-123' })
      .expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const name = `Fin ${Math.random().toString(36).slice(2, 10)}`;
    const comp = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name }).expect(201);
    return { auth, companyId: comp.body.id as string };
  }

  async function money(companyId: string): Promise<number> {
    return Number((await db.query<{ m: number }>('SELECT money_cents AS m FROM companies WHERE id = $1', [companyId])).rows[0].m);
  }

  async function finance(s: S) {
    return (await http().get(`/api/companies/${s.companyId}/finance`).set(s.auth).expect(200)).body;
  }

  function takeLoan(s: S, amountCents: number, installments: number) {
    return http().post(`/api/companies/${s.companyId}/loans`).set(s.auth).send({ amountCents, installments });
  }

  /** Faz de conta que o próximo vencimento de todos os contratos foi `hours` atrás. */
  async function dueHoursAgo(companyId: string, hours: number) {
    await db.query("UPDATE loans SET next_due_at = now() - make_interval(hours => $2) WHERE company_id = $1 AND status = 'ativo'", [companyId, hours]);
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

  it('visão inicial: rating C, limite de 20 milhões de centavos, sem empréstimos', async () => {
    const s = await setup();
    const f = await finance(s);
    expect(f).toMatchObject({ rating: 'C', limitCents: 20_000_000, exposureCents: 0, availableCents: 20_000_000, moneyCents: 5_000_000 });
    expect(f.rates.taxaPorParcelaBp).toBe(200);
    expect(f.loans).toEqual([]);
  });

  it('contrata: crédito entra no caixa pelo ledger e o contrato tem juros e parcelas exatos', async () => {
    const s = await setup();
    const r = await takeLoan(s, 1_000_000, 12).expect(201);
    expect(r.body).toMatchObject({ principalCents: 1_000_000, totalCents: 1_240_000, installments: 12, installmentCents: 103_334, lastInstallmentCents: 103_326 });
    expect(await money(s.companyId)).toBe(6_000_000);
    const ledger = await db.query("SELECT amount_cents AS a FROM transactions_ledger WHERE company_id = $1 AND kind = 'emprestimo_recebido'", [s.companyId]);
    expect(Number(ledger.rows[0].a)).toBe(1_000_000);
    await expectLedgerMatchesMoney(s.companyId);
  });

  it('recusa valor abaixo do mínimo, parcelas fora da faixa e valor acima do limite do rating', async () => {
    const s = await setup();
    await takeLoan(s, 50_000, 12).expect(422);
    await takeLoan(s, 1_000_000, 2).expect(422);
    await takeLoan(s, 1_000_000, 61).expect(400);
    await takeLoan(s, 25_000_000, 12).expect(422); // total acima de 20 milhões
    expect(await money(s.companyId)).toBe(5_000_000);
  });

  it('dois períodos vencidos com caixa: paga as duas parcelas pelo ledger e reduz o saldo', async () => {
    const s = await setup();
    await takeLoan(s, 1_000_000, 12).expect(201);
    await dueHoursAgo(s.companyId, 25); // dois períodos de 24 h vencidos
    const f = await finance(s);
    const loan = f.loans[0];
    expect(loan.scheduled).toBe(2);
    expect(loan.balanceCents).toBe(1_240_000 - 2 * 103_334);
    expect(loan.overdueCents).toBe(0);
    expect(loan.missedPeriods).toBe(0);

    const paid = await db.query("SELECT COALESCE(SUM(amount_cents), 0)::bigint AS s FROM transactions_ledger WHERE company_id = $1 AND kind = 'parcela_emprestimo'", [s.companyId]);
    expect(Number(paid.rows[0].s)).toBe(-2 * 103_334);
    expect(f.report.byKind.find((k: any) => k.kind === 'parcela_emprestimo').totalCents).toBe(-2 * 103_334);
    expect(f.report.incomeCents).toBeGreaterThan(0);
    expect(f.report.expenseCents).toBeLessThan(0);
    await expectLedgerMatchesMoney(s.companyId);
  });

  it('sem caixa por três períodos: inadimplência definitiva, rating D e limite de 5 milhões', async () => {
    const s = await setup();
    await takeLoan(s, 1_000_000, 12).expect(201);
    // Zera o caixa com contratações de executivos (3 + 3 milhões).
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-operacoes' }).expect(201);
    await http().post(`/api/companies/${s.companyId}/executives`).set(s.auth).send({ roleSlug: 'diretor-comercial' }).expect(201);
    expect(await money(s.companyId)).toBe(0);

    await dueHoursAgo(s.companyId, 73); // quatro períodos vencidos
    const f = await finance(s);
    const loan = f.loans[0];
    expect(loan.defaulted).toBe(true);
    expect(loan.missedPeriods).toBe(4);
    expect(loan.overdueCents).toBe(4 * 103_334);
    expect(f.rating).toBe('D');
    expect(f.limitCents).toBe(5_000_000);

    // Limite de D: 5 milhões menos o saldo de 1,24 milhão em aberto. Um contrato de 4 milhões não cabe.
    await takeLoan(s, 4_000_000, 12).expect(422);
    await expectLedgerMatchesMoney(s.companyId);
  });

  it('quitar um contrato sem atraso sobe o rating para B', async () => {
    const s = await setup();
    await takeLoan(s, 100_000, 3).expect(201); // total 106.000; parcelas 35.334, 35.334 e 35.332
    expect((await finance(s)).rating).toBe('C');
    await dueHoursAgo(s.companyId, 49); // três períodos vencidos: quita de uma vez
    const f = await finance(s);
    expect(f.loans[0]).toMatchObject({ status: 'quitado', balanceCents: 0, defaulted: false });
    expect(f.rating).toBe('B');
    expect(f.limitCents).toBe(50_000_000);
    await expectLedgerMatchesMoney(s.companyId);
  });
});
