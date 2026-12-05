import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { ProductionService } from './production.service';
import { ProductionBodyDto, ProductionQuoteQueryDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('resources')
export class ResourcesController {
  constructor(private readonly production: ProductionService) {}

  @Get()
  catalog() {
    return this.production.catalog();
  }
}

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId/production')
export class ProductionController {
  constructor(private readonly production: ProductionService) {}

  @Get('quote')
  quote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Query() q: ProductionQuoteQueryDto,
  ) {
    return this.production.quote(user.id, companyId, q.buildingId, q.resourceSlug, q.quantity, q.quality ?? 0);
  }

  @Post()
  start(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() body: ProductionBodyDto,
  ) {
    return this.production.start(user.id, companyId, body.buildingId, body.resourceSlug, body.quantity, body.quality ?? 0);
  }
}
