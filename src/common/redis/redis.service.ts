import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

/**
 * Cliente Redis compartido para datos efímeros (posición en vivo de los
 * repartidores, límites de frecuencia entre instancias, caché de ETA).
 * Es best-effort: si Redis no responde, los métodos devuelven null/false y el
 * llamador sigue (la posición también se muestrea en la base).
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;

  private get redis(): Redis {
    if (!this.client) {
      this.client = new Redis({
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        password: process.env.REDIS_PASSWORD,
        lazyConnect: false,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      });
      this.client.on('error', (err) => this.logger.warn(`Redis: ${err.message}`));
    }
    return this.client;
  }

  async onModuleDestroy() {
    await this.client?.quit().catch(() => undefined);
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      const v = await this.redis.get(key);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
      return true;
    } catch {
      return false;
    }
  }

  /** SET NX con TTL: true si esta llamada tomó la llave (límite de frecuencia / candado). */
  async acquire(key: string, ttlMs: number): Promise<boolean> {
    try {
      return (await this.redis.set(key, '1', 'PX', ttlMs, 'NX')) === 'OK';
    } catch {
      return true; // sin Redis no se bloquea el flujo
    }
  }

  /**
   * Candado exclusivo con dueño: devuelve un token si se tomó la llave (o un
   * token "sin-redis" si Redis no responde, para no bloquear el flujo) y null
   * si otro proceso ya lo tiene. Liberar siempre con unlock(key, token).
   */
  async lock(key: string, ttlMs: number): Promise<string | null> {
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    try {
      return (await this.redis.set(key, token, 'PX', ttlMs, 'NX')) === 'OK' ? token : null;
    } catch {
      return 'no-redis';
    }
  }

  /** Libera el candado solo si sigue siendo de este token (no borra el de otro). */
  async unlock(key: string, token: string): Promise<void> {
    if (token === 'no-redis') return;
    try {
      await this.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        key,
        token,
      );
    } catch {
      /* best-effort: el TTL lo libera igual */
    }
  }

  async deleteKey(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch {
      /* best-effort */
    }
  }

  async incrementCounter(key: string, ttlSeconds: number): Promise<boolean> {
    return (await this.incrementAndGetCounter(key, ttlSeconds)) !== null;
  }

  async incrementAndGetCounter(key: string, ttlSeconds: number): Promise<number | null> {
    try {
      const count = await this.redis.eval(
        `local value = redis.call('incr', KEYS[1])
         if value == 1 then redis.call('expire', KEYS[1], ARGV[1]) end
         return value`,
        1,
        key,
        ttlSeconds,
      );
      return Number(count);
    } catch {
      return null;
    }
  }

  async zadd(key: string, score: number, member: string): Promise<void> {
    try {
      await this.redis.zadd(key, score, member);
    } catch {
      /* best-effort */
    }
  }

  async zrangeByScore(key: string, min: number, max = '+inf' as number | string): Promise<string[]> {
    try {
      return await this.redis.zrangebyscore(key, min, max);
    } catch {
      return [];
    }
  }

  async zremRangeByScore(key: string, min: number | string, max: number): Promise<void> {
    try {
      await this.redis.zremrangebyscore(key, min, max);
    } catch {
      /* best-effort */
    }
  }

  async mgetJson<T>(keys: string[]): Promise<(T | null)[]> {
    if (!keys.length) return [];
    try {
      const values = await this.redis.mget(...keys);
      return values.map((v) => (v ? (JSON.parse(v) as T) : null));
    } catch {
      return keys.map(() => null);
    }
  }
}

@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
