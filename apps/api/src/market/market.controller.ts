import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { MarketService } from './market.service';
import { BookQueryDto, BuyDto, CreateOrderDto, HistoryQueryDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('market/:realmSlug/:resourceSlug')
export class MarketPublicController {
  constructor(private readonly market: MarketService) {}

  @Get('book')
  book(@Param('realmSlug') realmSlug: string, @Param('resourceSlug') resourceSlug: string, @Query() q: BookQueryDto) {
    return this.market.book(realmSlug, resourceSlug, q.quality ?? 0);
  }

  @Get('history')
  history(@Param('realmSlug') realmSlug: string, @Param('resourceSlug') resourceSlug: string, @Query() q: HistoryQueryDto) {
    return this.market.history(realmSlug, resourceSlug, q.days ?? 30);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId/market')
export class MarketCompanyController {
  constructor(private readonly market: MarketService) {}

  @Get('orders')
  myOrders(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.market.myOrders(user.id, companyId);
  }

  @Post('orders')
  create(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: CreateOrderDto) {
    return this.market.createOrder(user.id, companyId, {
      resourceSlug: body.resourceSlug,
      quality: body.quality ?? 0,
      pricePerUnit: body.pricePerUnit,
      quantity: body.quantity,
    });
  }

  @Delete('orders/:orderId')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.market.cancelOrder(user.id, companyId, orderId);
  }

  @Post('buy')
  buy(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: BuyDto) {
    return this.market.buy(user.id, companyId, {
      resourceSlug: body.resourceSlug,
      minQuality: body.minQuality ?? 0,
      quantity: body.quantity,
    });
  }
}
