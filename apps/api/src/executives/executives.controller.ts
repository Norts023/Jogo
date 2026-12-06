import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { ExecutivesService } from './executives.service';
import { HireExecutiveDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId/executives')
export class ExecutivesController {
  constructor(private readonly executives: ExecutivesService) {}

  @Get()
  overview(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.executives.overview(user.id, companyId);
  }

  @Post()
  hire(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: HireExecutiveDto) {
    return this.executives.hire(user.id, companyId, body.roleSlug);
  }

  @Delete(':roleSlug')
  dismiss(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('roleSlug') roleSlug: string) {
    return this.executives.dismiss(user.id, companyId, roleSlug);
  }
}
