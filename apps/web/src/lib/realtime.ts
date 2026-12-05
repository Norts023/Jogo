import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { session } from './api';

export interface MarketUpdate {
  type: 'oferta_criada' | 'oferta_cancelada' | 'negocio';
  resourceSlug: string;
}

/** Assina as atualizações do mercado do reino (WebSocket autenticado com o token da sessão). */
export function useMarketRealtime(realmSlug: string | undefined, onUpdate: (u: MarketUpdate) => void) {
  const handler = useRef(onUpdate);
  handler.current = onUpdate;

  useEffect(() => {
    if (!realmSlug) return;
    const socket = io({ auth: { token: session.getToken() }, transports: ['websocket'] });
    socket.on('connect', () => socket.emit('market:subscribe', { realmSlug }));
    socket.on('market:update', (u: MarketUpdate) => handler.current(u));
    return () => {
      socket.disconnect();
    };
  }, [realmSlug]);
}
