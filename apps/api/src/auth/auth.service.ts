import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Db } from '../db/db.module';
import { loadEnv } from '../config/env';

export interface PublicUser {
  id: string;
  email: string;
}

const BCRYPT_COST = 12;

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly jwt: JwtService,
  ) {}

  async register(email: string, password: string): Promise<{ token: string; user: PublicUser }> {
    const normalized = email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    try {
      const { rows } = await this.db.query<{ id: string; email: string }>(
        'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
        [normalized, passwordHash],
      );
      return this.issue(rows[0]);
    } catch (err: any) {
      if (err?.code === '23505') throw new ConflictException('Este email já está cadastrado');
      throw err;
    }
  }

  async login(email: string, password: string): Promise<{ token: string; user: PublicUser }> {
    const { rows } = await this.db.query<{ id: string; email: string; password_hash: string }>(
      'SELECT id, email, password_hash FROM users WHERE email = $1',
      [email.trim().toLowerCase()],
    );
    const user = rows[0];
    // Mesma mensagem para email inexistente e senha errada (não vaza quem tem conta).
    const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !ok) throw new UnauthorizedException('Email ou senha inválidos');
    return this.issue(user);
  }

  async findPublicUser(id: string): Promise<PublicUser | null> {
    const { rows } = await this.db.query<PublicUser>('SELECT id, email FROM users WHERE id = $1', [id]);
    return rows[0] ?? null;
  }

  private issue(user: PublicUser) {
    const token = this.jwt.sign({ sub: user.id, email: user.email }, { expiresIn: loadEnv().JWT_EXPIRES_IN as any });
    return { token, user: { id: user.id, email: user.email } };
  }
}
