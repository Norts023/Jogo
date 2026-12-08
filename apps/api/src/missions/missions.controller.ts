import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { MissionsService } from './missions.service';

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId/missions')
export class MissionsController {
  constructor(private readonly missions: MissionsService) {}

  @Get()
  overview(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.missions.overview(user.id, companyId);
  }

  @Post(':slug/accept')
  accept(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('slug') slug: string) {
    return this.missions.accept(user.id, companyId, slug);
  }

  @Post(':slug/claim')
  claim(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('slug') slug: string) {
    return this.missions.claim(user.id, companyId, slug);
  }
}
