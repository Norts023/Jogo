import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { ResearchService } from './research.service';
import { StartResearchDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId/research')
export class ResearchController {
  constructor(private readonly research: ResearchService) {}

  @Get()
  overview(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.research.overview(user.id, companyId);
  }

  @Post()
  start(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: StartResearchDto) {
    return this.research.start(user.id, companyId, body.projectSlug);
  }
}
