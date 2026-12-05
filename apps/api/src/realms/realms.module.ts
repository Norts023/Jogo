import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealmsController } from './realms.controller';

@Module({
  imports: [AuthModule],
  controllers: [RealmsController],
})
export class RealmsModule {}
