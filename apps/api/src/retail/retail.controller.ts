import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { RetailService } from './retail.service';
import { StockDto, WithdrawDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('retail/:realmSlug')
export class RetailPublicController {
  constructor(private readonly retail: RetailService) {}

  @Get('demand')
  demand(@Param('realmSlug') realmSlug: string) {
    return this.retail.demand(realmSlug);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId/retail')
export class RetailCompanyController {
  constructor(private readonly retail: RetailService) {}

  @Get('stores')
  stores(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.retail.stores(user.id, companyId);
  }

  @Post('listings')
  stock(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: StockDto) {
    return this.retail.stock(user.id, companyId, {
      buildingId: body.buildingId,
      resourceSlug: body.resourceSlug,
      pricePerUnit: body.pricePerUnit,
      quantityToShelf: body.quantityToShelf ?? 0,
    });
  }

  @Post('listings/:listingId/withdraw')
  withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('listingId', ParseUUIDPipe) listingId: string,
    @Body() body: WithdrawDto,
  ) {
    return this.retail.withdraw(user.id, companyId, listingId, body.quantity);
  }
}
