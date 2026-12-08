import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { AuctionsService } from './auctions.service';
import { BidDto, CreateAuctionDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('auctions/:realmSlug')
export class AuctionsPublicController {
  constructor(private readonly auctions: AuctionsService) {}

  @Get()
  open(@Param('realmSlug') realmSlug: string) {
    return this.auctions.open(realmSlug);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId/auctions')
export class AuctionsCompanyController {
  constructor(private readonly auctions: AuctionsService) {}

  @Get()
  mine(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.auctions.mine(user.id, companyId);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: CreateAuctionDto) {
    return this.auctions.create(user.id, companyId, body);
  }

  @Post(':auctionId/bids')
  bid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @Body() body: BidDto,
  ) {
    return this.auctions.bid(user.id, companyId, auctionId, body.amountCents);
  }
}
