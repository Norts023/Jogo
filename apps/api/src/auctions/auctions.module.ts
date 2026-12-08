import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuctionsCompanyController, AuctionsPublicController } from './auctions.controller';
import { AuctionsService } from './auctions.service';

@Module({
  imports: [AuthModule],
  controllers: [AuctionsPublicController, AuctionsCompanyController],
  providers: [AuctionsService],
})
export class AuctionsModule {}
