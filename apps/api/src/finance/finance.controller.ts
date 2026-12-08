import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/auth.types';
import { FinanceService } from './finance.service';
import { TakeLoanDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('companies/:companyId')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('finance')
  overview(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.finance.overview(user.id, companyId);
  }

  @Post('loans')
  take(@CurrentUser() user: AuthenticatedUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: TakeLoanDto) {
    return this.finance.take(user.id, companyId, body.amountCents, body.installments);
  }
}
