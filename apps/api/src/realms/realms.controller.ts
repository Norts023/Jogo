import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { Db } from '../db/db.module';

@UseGuards(JwtAuthGuard)
@Controller('realms')
export class RealmsController {
  constructor(private readonly db: Db) {}

  /** Lista os reinos e, para cada um, a empresa do usuário logado (se houver). */
  @Get()
  async list(@CurrentUser() user: AuthenticatedUser) {
    const { rows } = await this.db.query<{
      id: number;
      slug: string;
      name: string;
      description: string;
      starting_capital_cents: number;
      company_id: string | null;
    }>(
      `SELECT r.id, r.slug, r.name, r.description, r.starting_capital_cents, c.id AS company_id
         FROM realms r
         LEFT JOIN companies c ON c.realm_id = r.id AND c.user_id = $1
        ORDER BY r.id`,
      [user.id],
    );
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      startingCapital: r.starting_capital_cents,
      myCompanyId: r.company_id,
    }));
  }
}
