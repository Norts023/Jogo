import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { loadEnv } from '../config/env';

// BIGINT (OID 20) volta como número. Dinheiro em centavos cabe com folga em
// Number.MAX_SAFE_INTEGER (~9e15 centavos = R$ 90 trilhões).
types.setTypeParser(20, (v) => Number(v));
// NUMERIC (OID 1700) para abundância e taxas: valores de balanceamento com decimais.
types.setTypeParser(1700, (v) => Number(v));

export const DB_POOL = Symbol('DB_POOL');

@Injectable()
export class Db implements OnModuleDestroy {
  constructor(readonly pool: Pool) {}

  query<T extends QueryResultRow = any>(text: string, params: unknown[] = []) {
    return this.pool.query<T>(text, params);
  }

  /** Executa `fn` dentro de uma transação. Rollback automático em erro. */
  async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DB_POOL,
      useFactory: () => new Pool({ connectionString: loadEnv().DATABASE_URL, max: 10 }),
    },
    {
      provide: Db,
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new Db(pool),
    },
  ],
  exports: [Db],
})
export class DbModule {}
