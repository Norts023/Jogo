import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RetailCompanyController, RetailPublicController } from './retail.controller';
import { RetailService } from './retail.service';

@Module({
  imports: [AuthModule],
  controllers: [RetailPublicController, RetailCompanyController],
  providers: [RetailService],
})
export class RetailModule {}
