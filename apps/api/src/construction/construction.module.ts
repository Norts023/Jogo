import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BuildingTypesController, ConstructionController } from './construction.controller';
import { ConstructionService } from './construction.service';

@Module({
  imports: [AuthModule],
  controllers: [BuildingTypesController, ConstructionController],
  providers: [ConstructionService],
  exports: [ConstructionService],
})
export class ConstructionModule {}
