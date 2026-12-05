import { Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, OnGatewayConnection, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { Db } from '../db/db.module';

/**
 * Tempo real do mercado. Cada cliente autenticado (JWT no handshake) entra na sala
 * do reino que assina. Eventos só carregam o que mudou; o cliente recarrega o livro.
 */
@WebSocketGateway({ cors: { origin: true } })
export class MarketGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private readonly log = new Logger(MarketGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly db: Db,
  ) {}

  async handleConnection(client: Socket) {
    const token = client.handshake.auth?.token as string | undefined;
    try {
      if (!token) throw new Error('sem token');
      client.data.user = await this.jwt.verifyAsync<{ sub: string }>(token);
    } catch {
      client.disconnect(true);
    }
  }

  @SubscribeMessage('market:subscribe')
  async subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { realmSlug: string }) {
    if (!client.data.user) return { ok: false, error: 'não autenticado' };
    const { rows } = await this.db.query<{ id: number }>('SELECT id FROM realms WHERE slug = $1', [body?.realmSlug ?? '']);
    if (!rows[0]) return { ok: false, error: 'reino não encontrado' };
    await client.join(this.room(rows[0].id));
    return { ok: true };
  }

  /** Chamado pelo serviço depois do COMMIT. */
  emitUpdate(realmId: number, payload: { type: string; resourceSlug: string }) {
    this.server?.to(this.room(realmId)).emit('market:update', payload);
    this.log.debug(`market:update ${JSON.stringify(payload)} realm=${realmId}`);
  }

  private room(realmId: number) {
    return `realm:${realmId}`;
  }
}
