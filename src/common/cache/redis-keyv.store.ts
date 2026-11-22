/**
 * Almacén de Keyv sobre un cliente de node-redis (el que abre
 * cache-manager-redis-yet).
 *
 * Por qué existe: @nestjs/cache-manager v3+ (cache-manager v7) IGNORA la
 * opción `store` y solo acepta `stores` (instancias de Keyv). Con la
 * configuración anterior la caché quedaba EN MEMORIA de cada proceso: no la
 * compartían varias instancias y nada externo (un seed, otro proceso) la podía
 * invalidar — fallo B2 del 23-10-2026 (categorías desactualizadas tras el seed).
 *
 * Todas las claves de la caché HTTP quedan bajo el prefijo `cache:` para poder
 * limpiarlas sin tocar las colas de Bull ni el rate limit, que usan el mismo Redis.
 *
 * Es best-effort: si Redis no responde en OP_TIMEOUT_MS la operación se
 * considera un "miss" y la petición sigue (sin caché) en lugar de colgarse.
 */
import { Logger } from '@nestjs/common';

export const API_CACHE_NAMESPACE = 'cache';
const OP_TIMEOUT_MS = 800;

type NodeRedisLike = {
  isReady?: boolean;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: { PX?: number }): Promise<unknown>;
  del(key: string | string[]): Promise<number>;
  exists(key: string): Promise<number>;
  scan(cursor: any, opts: { MATCH: string; COUNT: number }): Promise<{ cursor: number | string; keys: string[] }>;
  quit?(): Promise<unknown>;
};

function withTimeout<T>(p: Promise<T>, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p.catch(() => fallback),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), OP_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Borra por patrón con SCAN (nunca KEYS ni FLUSHDB: el Redis es compartido). */
export async function deleteRedisKeysByPattern(client: NodeRedisLike, pattern: string): Promise<number> {
  let cursor: number | string = 0;
  let deleted = 0;
  do {
    const res = await client.scan(cursor, { MATCH: pattern, COUNT: 500 });
    cursor = res.cursor;
    if (res.keys.length) deleted += await client.del(res.keys);
  } while (String(cursor) !== '0');
  return deleted;
}

export class RedisKeyvStore {
  /** Keyv asigna aquí su namespace ("cache"). */
  namespace?: string;
  readonly opts = { dialect: 'redis' };

  private readonly logger = new Logger(RedisKeyvStore.name);

  constructor(private readonly client: NodeRedisLike) {}

  private get ready() {
    return this.client.isReady !== false;
  }

  async get(key: string): Promise<string | undefined> {
    if (!this.ready) return undefined;
    const v = await withTimeout(this.client.get(key), null);
    return v ?? undefined;
  }

  async set(key: string, value: unknown, ttl?: number): Promise<boolean> {
    if (!this.ready) return false;
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    const op = ttl && ttl > 0 ? this.client.set(key, raw, { PX: Math.ceil(ttl) }) : this.client.set(key, raw);
    return withTimeout(op.then(() => true), false);
  }

  async delete(key: string): Promise<boolean> {
    const deleted = this.ready
      ? await withTimeout<number | undefined>(this.client.del(key), undefined)
      : undefined;
    if (deleted === undefined) {
      this.logger.warn(`Redis no disponible al invalidar la clave ${key}`);
    }
    return (deleted ?? 0) > 0;
  }

  async has(key: string): Promise<boolean> {
    if (!this.ready) return false;
    return withTimeout(this.client.exists(key).then((n) => n > 0), false);
  }

  /** Limpia solo las claves de la caché HTTP (`cache:*`). */
  async clear(): Promise<void> {
    if (!this.ready) return;
    await deleteRedisKeysByPattern(this.client, `${this.namespace ?? API_CACHE_NAMESPACE}:*`).catch(() => undefined);
  }

  async disconnect(): Promise<void> {
    await this.client.quit?.().catch(() => undefined);
  }
}
