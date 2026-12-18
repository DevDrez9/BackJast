import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { LIVES_SIG_HEADER, LIVES_TS_HEADER, LiveTokenClaims, signLiveToken, signLivesBody } from './lives-security.util';

export const MSG_LIVES_UNAVAILABLE = 'Los lives no están disponibles en este momento. Intenta más tarde.';

/** Sala creada en el microservicio. */
export interface LiveRoom {
  roomId: string;
  /** URL de reproducción (HLS/WebRTC) para los espectadores */
  playbackUrl: string | null;
  /** Ingesta para la tienda (WHIP / RTMP). Solo se le entrega al dueño del live. */
  ingestUrl: string | null;
  streamKey: string | null;
}

/** Eventos que el back empuja a la sala (el microservicio los reenvía a los sockets del live). */
export type LiveRoomEvent =
  | 'gift.sent'
  | 'product.pinned'
  | 'product.unpinned'
  | 'catalog.updated'
  | 'product.stock'
  | 'order.purchased'
  | 'live.ending';

/**
 * Cliente HTTP del microservicio de lives (docs/lives-microservicio.md).
 * Firma cada llamada con HMAC (LIVES_SERVICE_SECRET). Sin LIVES_SERVICE_URL
 * el back funciona igual (catálogo, monedas, regalos, programación de lives) y
 * solo empezar / unirse a un live responde 503.
 */
@Injectable()
export class LivesClientService {
  private readonly logger = new Logger(LivesClientService.name);

  get baseUrl() {
    return (process.env.LIVES_SERVICE_URL ?? '').replace(/\/+$/, '');
  }

  get configured() {
    return Boolean(this.baseUrl && process.env.LIVES_SERVICE_SECRET && process.env.LIVES_TOKEN_SECRET);
  }

  /** URL pública del WebSocket del microservicio para la app (la usa el front tal cual). */
  get publicWsUrl(): string | null {
    return process.env.LIVES_PUBLIC_WS_URL || null;
  }

  assertConfigured() {
    if (!this.configured) throw new ServiceUnavailableException(MSG_LIVES_UNAVAILABLE);
  }

  async request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
    this.assertConfigured();
    const raw = body === undefined ? '' : JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Number(process.env.LIVES_SERVICE_TIMEOUT_MS) || 5000);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          [LIVES_TS_HEADER]: String(ts),
          [LIVES_SIG_HEADER]: signLivesBody(process.env.LIVES_SERVICE_SECRET!, ts, raw),
        },
        body: method === 'GET' ? undefined : raw,
        signal: ctrl.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
      return (text ? JSON.parse(text) : {}) as T;
    } catch (err) {
      this.logger.error(`Microservicio de lives ${method} ${path}: ${(err as Error)?.message ?? err}`);
      throw new ServiceUnavailableException(MSG_LIVES_UNAVAILABLE);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Crea (o devuelve, si ya existe) la sala del live. Idempotente por liveId. */
  setBlockedWords(roomId: string, words: string[]) {
    return this.request<{ ok: boolean }>('POST', `/v1/rooms/${encodeURIComponent(roomId)}/blocked-words`, { words });
  }

  createRoom(live: { id: string; sellerId: string; title: string; blockedWords?: string[] }) {
    return this.request<LiveRoom>('POST', '/v1/rooms', { liveId: live.id, sellerId: live.sellerId, title: live.title, blockedWords: live.blockedWords });
  }

  /** Cierra la sala: corta la transmisión, desconecta espectadores y dispara live.ended. */
  endRoom(roomId: string, reason: string) {
    return this.request<{ ok: boolean }>('POST', `/v1/rooms/${encodeURIComponent(roomId)}/end`, { reason });
  }

  /** Expulsa / silencia a un usuario de la sala (moderación de la tienda). */
  moderate(roomId: string, userId: string, action: 'MUTE' | 'KICK' | 'UNMUTE') {
    return this.request<{ ok: boolean }>('POST', `/v1/rooms/${encodeURIComponent(roomId)}/moderation`, { userId, action });
  }

  /**
   * Evento para los espectadores del live (regalo, producto fijado, stock…).
   * Nunca rompe la operación del back: si el microservicio no responde se registra y sigue.
   */
  async pushEvent(roomId: string | null | undefined, event: LiveRoomEvent, payload: unknown): Promise<boolean> {
    if (!roomId || !this.configured) return false;
    try {
      await this.request('POST', `/v1/rooms/${encodeURIComponent(roomId)}/events`, { event, payload, at: new Date().toISOString() });
      return true;
    } catch {
      return false;
    }
  }

  /** Token de la app para el WebSocket / media del microservicio. */
  token(claims: LiveTokenClaims) {
    this.assertConfigured();
    const ttl = claims.role === 'PUBLISHER' ? Number(process.env.LIVES_PUBLISHER_TOKEN_TTL_SEC) || 4 * 60 * 60 : Number(process.env.LIVES_VIEWER_TOKEN_TTL_SEC) || 2 * 60 * 60;
    return signLiveToken(process.env.LIVES_TOKEN_SECRET!, claims, ttl);
  }
}
