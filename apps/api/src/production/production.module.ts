import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProductionController, ResourcesController } from './production.controller';
import { ProductionService } from './production.service';

@Module({
  imports: [AuthModule],
  controllers: [ResourcesController, ProductionController],
  providers: [ProductionService],
})
export class ProductionModule {}
