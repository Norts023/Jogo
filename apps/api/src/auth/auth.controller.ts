import { Body, Controller, Get, HttpCode, NotFoundException, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './auth.guard';
import { CurrentUser } from './current-user.decorator';
import { AuthenticatedUser } from './auth.types';
import { CredentialsDto } from './dto';

const AUTH_RATE_LIMIT = Number(process.env.AUTH_RATE_LIMIT ?? 10);

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // Anti-força-bruta: por padrão 10 tentativas por minuto por IP nas rotas de credencial.
  @Throttle({ default: { limit: AUTH_RATE_LIMIT, ttl: 60_000 } })
  @Post('register')
  register(@Body() body: CredentialsDto) {
    return this.auth.register(body.email, body.password);
  }

  @Throttle({ default: { limit: AUTH_RATE_LIMIT, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() body: CredentialsDto) {
    return this.auth.login(body.email, body.password);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me(@CurrentUser() user: AuthenticatedUser) {
    const found = await this.auth.findPublicUser(user.id);
    if (!found) throw new NotFoundException('Usuário não encontrado');
    return found;
  }
}
