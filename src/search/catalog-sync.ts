/**
 * Mantenimiento del catálogo después de cargar datos "por fuera" de la API
 * (seeds, scripts, SQL a mano): reindexa MeiliSearch y limpia la caché HTTP
 * compartida en Redis (categorías, listados, portada, tiendas…).
 *
 * Lo usan prisma/seed.ts, prisma/seed-large.ts y scripts/reindex-search.ts.
 * Nunca lanza: informa por consola qué se pudo hacer y qué no.
 */
import Redis from 'ioredis';
import { MeiliSearchService } from './meili-search.service';
import { API_CACHE_NAMESPACE } from '../common/cache/redis-keyv.store';

type Log = Pick<Console, 'log' | 'warn' | 'error'>;

/** Borra las claves `cache:*` (nunca toca Bull ni el rate limit). */
export async function flushApiCache(log: Log = console): Promise<number | null> {
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    lazyConnect: true,
    connectTimeout: 3000,
    maxRetriesPerRequest: 1,
  });
  redis.on('error', () => undefined);
  try {
    await redis.connect();
    let cursor = '0';
    let deleted = 0;
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${API_CACHE_NAMESPACE}:*`, 'COUNT', 500);
      cursor = next;
      if (keys.length) deleted += await redis.del(...keys);
    } while (cursor !== '0');
    log.log(`  Caché HTTP (Redis): ${deleted} claves borradas`);
    return deleted;
  } catch (err: any) {
    log.error(`  ✖ No se pudo limpiar la caché de Redis (${err?.message ?? err}). Reinicia el backend para no ver datos viejos.`);
    return null;
  } finally {
    redis.disconnect();
  }
}

/** Reindexa MeiliSearch desde Postgres (si USE_MEILISEARCH=true). */
export async function reindexSearch(prisma: any, log: Log = console): Promise<number | null> {
  if (process.env.USE_MEILISEARCH !== 'true') {
    log.log('  MeiliSearch deshabilitado (USE_MEILISEARCH≠true): la búsqueda usa Postgres');
    return null;
  }
  const search = new MeiliSearchService(prisma);
  try {
    const { indexed, tookMs } = await search.reindexAll();
    const status = await search.status();
    const docs = status.enabled && status.up ? status.documents : '?';
    log.log(`  MeiliSearch: ${indexed} productos indexados en ${(tookMs / 1000).toFixed(1)} s (documentos en el índice: ${docs})`);
    return indexed;
  } catch (err: any) {
    log.error(
      `  ✖ MeiliSearch NO se pudo reindexar (${err?.message ?? err}).\n` +
        '    La búsqueda seguirá funcionando con Postgres, pero revisa MEILISEARCH_HOST / MEILISEARCH_API_KEY y luego\n' +
        '    corre `npm run search:reindex` o el botón «Reindexar búsqueda» del admin (POST /products/reindex).',
    );
    return null;
  }
}

/** Reindexa y limpia la caché. */
export async function syncCatalogAfterDataLoad(prisma: any, log: Log = console) {
  log.log('Sincronizando búsqueda y caché…');
  const indexed = await reindexSearch(prisma, log);
  const flushed = await flushApiCache(log);
  return { indexed, flushed };
}
