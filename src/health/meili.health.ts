import { Injectable } from '@nestjs/common';
import { MeiliSearchService } from '../search/meili-search.service';

/**
 * Estado de MeiliSearch en /health. Nunca pone el servicio en "error" (503):
 * si Meili está caído, vacío o desincronizado la búsqueda sigue con Postgres,
 * así que se informa como "degraded" (HTTP 200, status global "degraded").
 */
@Injectable()
export class MeiliHealthIndicator {
  constructor(private readonly search: MeiliSearchService) {}

  async check(key: string) {
    const s = await this.search.status();
    if (!s.enabled) {
      return { [key]: { status: 'up', enabled: false, searchEngine: 'postgres' } };
    }
    if (!s.up) {
      return { [key]: { status: 'degraded', enabled: true, reachable: false, message: s.error, searchEngine: 'postgres' } };
    }
    return {
      [key]: {
        status: s.inSync ? 'up' : 'degraded',
        enabled: true,
        reachable: true,
        documents: s.documents,
        activeProducts: s.expected,
        inSync: s.inSync,
        isIndexing: s.isIndexing,
        reindexing: s.reindexing,
        searchEngine: 'meilisearch',
        ...(s.inSync ? {} : { message: 'Índice vacío o desincronizado: la búsqueda usa Postgres mientras se reindexa (POST /products/reindex)' }),
      },
    };
  }
}
