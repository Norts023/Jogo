import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Db } from '../db/db.module';

@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(private readonly db: Db) {}

  @Get()
  async check() {
    try {
      await this.db.query('SELECT 1');
      return { status: 'ok', database: 'ok' };
    } catch {
      return { status: 'degraded', database: 'down' };
    }
  }
}
