import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Db } from '../db/db.module';
import { ConstructionService } from '../construction/construction.service';

export interface CompanyView {
  id: string;
  name: string;
  logoUrl: string | null;
  money: number; // centavos
  companyLevel: number;
  companyValue: number; // centavos
  creditRating: string | null;
  createdAt: string;
  realm: { id: number; slug: string; name: string };
}

interface CompanyRow {
  id: string;
  name: string;
  logo_url: string | null;
  money_cents: number;
  company_level: number;
  company_value_cents: number;
  credit_rating: string | null;
  created_at: Date;
  realm_id: number;
  realm_slug: string;
  realm_name: string;
}

const SELECT_COMPANY = `
  SELECT c.id, c.name, c.logo_url, c.money_cents, c.company_level, c.company_value_cents,
         c.credit_rating, c.created_at, r.id AS realm_id, r.slug AS realm_slug, r.name AS realm_name
    FROM companies c
    JOIN realms r ON r.id = c.realm_id`;

export function toCompanyView(row: CompanyRow): CompanyView {
  return {
    id: row.id,
    name: row.name,
    logoUrl: row.logo_url,
    money: row.money_cents,
    companyLevel: row.company_level,
    companyValue: row.company_value_cents,
    creditRating: row.credit_rating,
    createdAt: row.created_at.toISOString(),
    realm: { id: row.realm_id, slug: row.realm_slug, name: row.realm_name },
  };
}

@Injectable()
export class CompaniesService {
  constructor(
    private readonly db: Db,
    private readonly construction: ConstructionService,
  ) {}

  async listMine(userId: string): Promise<CompanyView[]> {
    const { rows } = await this.db.query<CompanyRow>(
      `${SELECT_COMPANY} WHERE c.user_id = $1 ORDER BY r.id`,
      [userId],
    );
    return rows.map(toCompanyView);
  }

  /** Retorna a empresa só se pertencer ao usuário; senão 404 (não revela existência). */
  async getMine(userId: string, companyId: string): Promise<CompanyView> {
    const { rows } = await this.db.query<CompanyRow>(`${SELECT_COMPANY} WHERE c.id = $1 AND c.user_id = $2`, [
      companyId,
      userId,
    ]);
    if (!rows[0]) throw new NotFoundException('Empresa não encontrada');
    return toCompanyView(rows[0]);
  }

  /**
   * Cria a empresa no reino escolhido com o capital inicial do reino e grava a
   * movimentação inicial no ledger, tudo numa única transação.
   */
  async create(userId: string, realmSlug: string, name: string): Promise<CompanyView> {
    const trimmed = name.trim();
    try {
      const id = await this.db.withTransaction(async (client) => {
        const realm = await client.query<{ id: number; starting_capital_cents: number }>(
          'SELECT id, starting_capital_cents FROM realms WHERE slug = $1',
          [realmSlug],
        );
        if (!realm.rows[0]) throw new NotFoundException('Reino não encontrado');
        const { id: realmId, starting_capital_cents: capital } = realm.rows[0];

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO companies (user_id, realm_id, name, money_cents)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [userId, realmId, trimmed, capital],
        );
        const companyId = inserted.rows[0].id;

        await client.query(
          `INSERT INTO transactions_ledger (company_id, kind, amount_cents, balance_after_cents, metadata)
           VALUES ($1, 'capital_inicial', $2, $2, $3)`,
          [companyId, capital, JSON.stringify({ realmId })],
        );
        await this.construction.initializeCompanyAssets(client, companyId);
        return companyId;
      });
      return this.getMine(userId, id);
    } catch (err: any) {
      if (err?.code === '23505') {
        if (err.constraint === 'companies_one_per_user_realm') {
          throw new ConflictException('Você já tem uma empresa neste reino');
        }
        if (err.constraint === 'companies_name_per_realm') {
          throw new ConflictException('Já existe uma empresa com este nome neste reino');
        }
      }
      throw err;
    }
  }
}
