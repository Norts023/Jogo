import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Db } from '../src/db/db.module';
import { runMigrations } from '../src/db/migrate';

describe('Fundação (e2e)', () => {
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
    await db.query('TRUNCATE transactions_ledger, companies, users RESTART IDENTITY CASCADE');
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const credentials = (email = 'ana@example.com', password = 'senha-forte-123') => ({ email, password });

  async function registerAndLogin(email?: string) {
    const res = await http().post('/api/auth/register').send(credentials(email)).expect(201);
    return res.body as { token: string; user: { id: string; email: string } };
  }

  describe('health', () => {
    it('responde ok com banco disponível', async () => {
      const res = await http().get('/api/health').expect(200);
      expect(res.body).toEqual({ status: 'ok', database: 'ok' });
    });
  });

  describe('auth', () => {
    it('cadastra, normaliza email e devolve token', async () => {
      const res = await http()
        .post('/api/auth/register')
        .send({ email: '  Ana@Example.COM ', password: 'senha-forte-123' })
        .expect(201);
      expect(res.body.token).toEqual(expect.any(String));
      expect(res.body.user.email).toBe('ana@example.com');
      expect(res.body.user).not.toHaveProperty('password_hash');
    });

    it('não permite email duplicado', async () => {
      await registerAndLogin();
      await http().post('/api/auth/register').send(credentials()).expect(409);
    });

    it('valida email e senha curta', async () => {
      await http().post('/api/auth/register').send({ email: 'nao-e-email', password: 'senha-forte-123' }).expect(400);
      await http().post('/api/auth/register').send({ email: 'x@y.com', password: 'curta' }).expect(400);
    });

    it('rejeita campos extras (whitelist)', async () => {
      await http()
        .post('/api/auth/register')
        .send({ ...credentials(), money_cents: 999999 })
        .expect(400);
    });

    it('login com senha certa funciona; errada retorna 401 genérico', async () => {
      await registerAndLogin();
      await http().post('/api/auth/login').send(credentials()).expect(200);
      const wrong = await http().post('/api/auth/login').send(credentials('ana@example.com', 'senha-errada-999')).expect(401);
      const unknown = await http().post('/api/auth/login').send(credentials('ninguem@example.com')).expect(401);
      expect(wrong.body.message).toBe(unknown.body.message);
    });

    it('/auth/me exige token válido', async () => {
      await http().get('/api/auth/me').expect(401);
      await http().get('/api/auth/me').set('Authorization', 'Bearer lixo').expect(401);
      const { token, user } = await registerAndLogin();
      const me = await http().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
      expect(me.body).toEqual(user);
    });
  });

  describe('reinos', () => {
    it('lista os 2 reinos seedados sem empresa inicialmente', async () => {
      const { token } = await registerAndLogin();
      const res = await http().get('/api/realms').set('Authorization', `Bearer ${token}`).expect(200);
      expect(res.body.map((r: any) => r.slug)).toEqual(['iniciante', 'avancado']);
      expect(res.body.every((r: any) => r.myCompanyId === null)).toBe(true);
    });
  });

  describe('empresas', () => {
    it('cria empresa com capital inicial do reino e registra no ledger', async () => {
      const { token } = await registerAndLogin();
      const res = await http()
        .post('/api/companies')
        .set('Authorization', `Bearer ${token}`)
        .send({ realmSlug: 'iniciante', name: '  Padaria Central  ' })
        .expect(201);

      expect(res.body).toMatchObject({
        name: 'Padaria Central',
        money: 5000000,
        companyLevel: 1,
        companyValue: 0,
        realm: { slug: 'iniciante' },
      });

      const ledger = await db.query('SELECT kind, amount_cents, balance_after_cents FROM transactions_ledger');
      expect(ledger.rows).toEqual([{ kind: 'capital_inicial', amount_cents: 5000000, balance_after_cents: 5000000 }]);
    });

    it('uma empresa por conta por reino (409), mas pode ter uma em outro reino', async () => {
      const { token } = await registerAndLogin();
      const auth = { Authorization: `Bearer ${token}` };
      await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name: 'Alpha' }).expect(201);
      const dup = await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name: 'Beta' }).expect(409);
      expect(dup.body.message).toContain('já tem uma empresa');
      await http().post('/api/companies').set(auth).send({ realmSlug: 'avancado', name: 'Beta' }).expect(201);
    });

    it('nome único por reino (case-insensitive)', async () => {
      const a = await registerAndLogin('a@example.com');
      const b = await registerAndLogin('b@example.com');
      await http().post('/api/companies').set('Authorization', `Bearer ${a.token}`).send({ realmSlug: 'iniciante', name: 'Mesmo Nome' }).expect(201);
      const res = await http()
        .post('/api/companies')
        .set('Authorization', `Bearer ${b.token}`)
        .send({ realmSlug: 'iniciante', name: 'mesmo nome' })
        .expect(409);
      expect(res.body.message).toContain('nome');
    });

    it('reino inexistente retorna 404 e nome curto retorna 400', async () => {
      const { token } = await registerAndLogin();
      const auth = { Authorization: `Bearer ${token}` };
      await http().post('/api/companies').set(auth).send({ realmSlug: 'nao-existe', name: 'Teste' }).expect(404);
      await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name: 'ab' }).expect(400);
    });

    it('não falha a transação parcialmente: sem empresa, sem ledger', async () => {
      const { token } = await registerAndLogin();
      const auth = { Authorization: `Bearer ${token}` };
      await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name: 'Unica' }).expect(201);
      await http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name: 'Outra' }).expect(409);
      const count = await db.query('SELECT count(*)::int AS n FROM transactions_ledger');
      expect(count.rows[0].n).toBe(1);
    });

    it('lista só as empresas do próprio usuário e não expõe as de outros', async () => {
      const a = await registerAndLogin('a@example.com');
      const b = await registerAndLogin('b@example.com');
      const created = await http().post('/api/companies').set('Authorization', `Bearer ${a.token}`).send({ realmSlug: 'iniciante', name: 'De A' }).expect(201);

      const listB = await http().get('/api/companies').set('Authorization', `Bearer ${b.token}`).expect(200);
      expect(listB.body).toEqual([]);

      await http().get(`/api/companies/${created.body.id}`).set('Authorization', `Bearer ${b.token}`).expect(404);
      const own = await http().get(`/api/companies/${created.body.id}`).set('Authorization', `Bearer ${a.token}`).expect(200);
      expect(own.body.name).toBe('De A');
    });

    it('concorrência: 5 criações simultâneas no mesmo reino geram exatamente 1 empresa e 1 capital inicial', async () => {
      const { token } = await registerAndLogin();
      const auth = { Authorization: `Bearer ${token}` };
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map((i) => http().post('/api/companies').set(auth).send({ realmSlug: 'iniciante', name: `Corrida ${i}` })),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);

      const companies = await db.query('SELECT count(*)::int AS n FROM companies');
      const ledger = await db.query("SELECT count(*)::int AS n FROM transactions_ledger WHERE kind = 'capital_inicial'");
      expect(companies.rows[0].n).toBe(1);
      expect(ledger.rows[0].n).toBe(1);
    });

    it('id inválido retorna 400', async () => {
      const { token } = await registerAndLogin();
      await http().get('/api/companies/nao-uuid').set('Authorization', `Bearer ${token}`).expect(400);
    });
  });
});
