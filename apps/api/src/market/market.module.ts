import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MarketCompanyController, MarketPublicController } from './market.controller';
import { MarketGateway } from './market.gateway';
import { MarketService } from './market.service';

@Module({
  imports: [AuthModule],
  controllers: [MarketPublicController, MarketCompanyController],
  providers: [MarketService, MarketGateway],
  exports: [MarketService],
})
export class MarketModule {}
