import { Module } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from './auth/auth.module';
import { CompaniesModule } from './companies/companies.module';
import { ConstructionModule } from './construction/construction.module';
import { ProductionModule } from './production/production.module';
import { MarketModule } from './market/market.module';
import { RetailModule } from './retail/retail.module';
import { ResearchModule } from './research/research.module';
import { ExecutivesModule } from './executives/executives.module';
import { FinanceModule } from './finance/finance.module';
import { MissionsModule } from './missions/missions.module';
import { AuctionsModule } from './auctions/auctions.module';
import { DbModule } from './db/db.module';
import { HealthController } from './health/health.controller';
import { RealmsModule } from './realms/realms.module';

@Module({
  imports: [
    DbModule,
    // Limite global: 120 requisições por minuto por IP. Rotas de auth têm limite próprio mais baixo.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: Number(process.env.GLOBAL_RATE_LIMIT ?? 120) }]),
    AuthModule,
    RealmsModule,
    CompaniesModule,
    ConstructionModule,
    ProductionModule,
    MarketModule,
    RetailModule,
    ResearchModule,
    ExecutivesModule,
    FinanceModule,
    MissionsModule,
    AuctionsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
