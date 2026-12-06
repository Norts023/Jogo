import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExecutivesController } from './executives.controller';
import { ExecutivesService } from './executives.service';

@Module({
  imports: [AuthModule],
  controllers: [ExecutivesController],
  providers: [ExecutivesService],
})
export class ExecutivesModule {}
