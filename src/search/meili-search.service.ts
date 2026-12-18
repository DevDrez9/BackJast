import { pausedStores } from '../plans/store-availability';
import { resolveSellerTerms } from '../plans/commission.util';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Meilisearch } from 'meilisearch';
import { PrismaService } from '../prisma/prisma.service';
import {
  PRODUCTS_INDEX,
  PRODUCTS_INDEX_SETTINGS,
  PRODUCTS_PRIMARY_KEY,
  SEARCH_DOCUMENT_INCLUDE,
  toSearchDocument,
} from './search-document';

/** Espera de tareas de Meili (crear índice, settings, lotes de documentos). */
const TASK_WAIT = { timeout: 120_000, interval: 250 };
const BATCH = 1000;
/** Diferencia tolerada entre Postgres y el índice antes de considerarlo desincronizado. */
const DRIFT_TOLERANCE = 0.02;
/** Mínimo entre dos reindexaciones automáticas. */
const AUTO_REINDEX_COOLDOWN_MS = 10 * 60_000;

export type SearchHits = { ids: string[]; total: number };

export type SearchIndexStatus =
  | { enabled: false }
  | { enabled: true; up: false; error: string }
  | { enabled: true; up: true; documents: number; expected: number; isIndexing: boolean; inSync: boolean; reindexing: boolean };

const ACTIVE_PRODUCT = { status: 'ACTIVE' as const, deletedAt: null };

function meiliErrorCode(err: any): string | undefined {
  return err?.cause?.code ?? err?.code;
}

/**
 * Índice de búsqueda de productos en MeiliSearch.
 *
 * - Se habilita con USE_MEILISEARCH=true (MEILISEARCH_HOST, MEILISEARCH_API_KEY).
 * - Al arrancar asegura el índice (clave primaria `id` + settings) y, si está
 *   vacío o desincronizado respecto de Postgres, lo reindexa en segundo plano.
 * - Es best-effort: si Meili falla, `search()` devuelve null y el llamador
 *   busca en Postgres. Ningún error de Meili rompe una publicación o la búsqueda.
 *
 * Se puede usar fuera de Nest (seeds): `new MeiliSearchService(prisma)`.
 */
@Injectable()
export class MeiliSearchService implements OnApplicationBootstrap {
  private readonly logger = new Logger('MeiliSearch');
  private readonly client: Meilisearch | null = null;
  private indexReady: Promise<void> | null = null;
  private reindexRun: Promise<{ indexed: number; tookMs: number }> | null = null;
  private lastAutoReindex = 0;
  private lastDriftCheck = 0;

  constructor(private readonly prisma: PrismaService) {
    if (process.env.USE_MEILISEARCH !== 'true') return;
    const apiKey = process.env.MEILISEARCH_API_KEY || undefined;
    if (!apiKey) {
      this.logger.warn('MEILISEARCH_API_KEY vacío: solo funciona con un Meili sin master key (desarrollo local).');
    }
    this.client = new Meilisearch({
      host: process.env.MEILISEARCH_HOST || 'http://localhost:7700',
      apiKey,
      timeout: Number(process.env.MEILISEARCH_TIMEOUT_MS) || 5000,
    });
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  private get index() {
    return this.client!.index(PRODUCTS_INDEX);
  }

  onApplicationBootstrap() {
    if (!this.client) {
      this.logger.log('USE_MEILISEARCH=false: la búsqueda por texto usa Postgres.');
      return;
    }
    // No bloquea el arranque
    void this.bootstrap();
  }

  private async bootstrap() {
    try {
      await this.ensureIndex();
      const status = await this.status();
      if (status.enabled && status.up) {
        this.logger.log(`Índice "${PRODUCTS_INDEX}": ${status.documents} documentos, ${status.expected} productos activos en Postgres`);
        if (!status.inSync) {
          this.logger.warn('Índice vacío o desincronizado: reindexando en segundo plano…');
          this.lastAutoReindex = Date.now();
          await this.reindexAll();
        }
      }
    } catch (err: any) {
      this.indexReady = null;
      this.logger.error(`No se pudo preparar el índice de búsqueda (se usará Postgres): ${err?.message ?? err}`);
    }
  }

  /**
   * Crea el índice con clave primaria `id` y aplica los settings. Si existe
   * sin clave primaria (índice creado por un updateSettings antiguo, donde
   * todas las altas fallaron) se borra y se vuelve a crear.
   */
  ensureIndex(): Promise<void> {
    if (!this.client) return Promise.resolve();
    if (!this.indexReady) {
      this.indexReady = this.doEnsureIndex().catch((err) => {
        this.indexReady = null;
        throw err;
      });
    }
    return this.indexReady;
  }

  private async doEnsureIndex() {
    const client = this.client!;
    let primaryKey: string | null | undefined;
    try {
      primaryKey = (await this.index.getRawInfo()).primaryKey;
    } catch (err) {
      if (meiliErrorCode(err) !== 'index_not_found') throw err;
      await this.expectTask(client.createIndex(PRODUCTS_INDEX, { primaryKey: PRODUCTS_PRIMARY_KEY }), 'crear índice');
      primaryKey = PRODUCTS_PRIMARY_KEY;
    }
    if (primaryKey !== PRODUCTS_PRIMARY_KEY) {
      this.logger.warn(`El índice "${PRODUCTS_INDEX}" tenía primaryKey=${primaryKey ?? 'null'}: se recrea con primaryKey=id`);
      await this.expectTask(client.deleteIndex(PRODUCTS_INDEX), 'borrar índice');
      await this.expectTask(client.createIndex(PRODUCTS_INDEX, { primaryKey: PRODUCTS_PRIMARY_KEY }), 'crear índice');
    }
    await this.expectTask(
      this.index.updateSettings({
        searchableAttributes: [...PRODUCTS_INDEX_SETTINGS.searchableAttributes],
        filterableAttributes: [...PRODUCTS_INDEX_SETTINGS.filterableAttributes],
        sortableAttributes: [...PRODUCTS_INDEX_SETTINGS.sortableAttributes],
        displayedAttributes: [...PRODUCTS_INDEX_SETTINGS.displayedAttributes],
      }),
      'configurar índice',
    );
  }

  /** Espera una tarea de Meili y lanza si terminó en error (las altas fallan de forma asíncrona). */
  private async expectTask(enqueued: { waitTask: (o?: any) => Promise<any> }, what: string) {
    const task = await enqueued.waitTask(TASK_WAIT);
    if (task?.status === 'failed') {
      throw new Error(`MeiliSearch (${what}): ${task.error?.message ?? 'tarea fallida'}`);
    }
    return task;
  }

  /**
   * Busca por texto. Devuelve los ids en orden de relevancia, o null si Meili
   * no está habilitado o falló (el llamador debe usar Postgres).
   */
  async search(
    q: string,
    opts: { limit: number; offset: number; sort?: 'recent' | 'popular'; filter: string[]; exact?: boolean },
  ): Promise<SearchHits | null> {
    if (!this.client) return null;
    try {
      await this.ensureIndex();
      // Los límites entre bloques requieren totales exactos. Con page, Meili
      // devuelve totalHits en lugar de una estimación que varía con el offset.
      const page = Math.floor(opts.offset / opts.limit) + 1;
      const start = opts.offset % opts.limit;
      const params = {
        ...(opts.exact ? { page, hitsPerPage: opts.limit } : { limit: opts.limit, offset: opts.offset }),
        attributesToRetrieve: ['id'],
        filter: opts.filter.length ? opts.filter : undefined,
        ...(opts.sort === 'recent' ? { sort: ['publishedAt:desc'] } : opts.sort === 'popular' ? { sort: ['viewCount:desc'] } : {}),
      };
      const res = await this.index.search(q, params);
      let hits = res.hits;
      if (opts.exact && start) {
        hits = hits.slice(start);
        if (opts.offset + hits.length < ((res as any).totalHits ?? 0)) {
          const next = await this.index.search(q, { ...params, page: page + 1 });
          hits = hits.concat(next.hits.slice(0, opts.limit - hits.length));
        }
      }
      return {
        ids: hits.map((h: any) => String(h.id)),
        total: (res as any).estimatedTotalHits ?? (res as any).totalHits ?? res.hits.length,
      };
    } catch (err: any) {
      this.logger.warn(`Búsqueda en Meili falló, se usa Postgres: ${err?.message ?? err}`);
      return null;
    }
  }

  /** Alta/actualización (o baja si ya no está activo) de un producto. No lanza. */
  syncProduct(productId: string): void {
    if (!this.client) return;
    void (async () => {
      const product = await this.prisma.product.findUnique({ where: { id: productId }, include: SEARCH_DOCUMENT_INCLUDE });
      if (!product || product.status !== 'ACTIVE' || product.deletedAt || !(await resolveSellerTerms(this.prisma, product.sellerId)).canSell) {
        await this.index.deleteDocument(productId);
        return;
      }
      await this.ensureIndex();
      await this.index.addDocuments([toSearchDocument(product as any)], { primaryKey: PRODUCTS_PRIMARY_KEY });
    })().catch((err) => this.logger.error(`No se pudo sincronizar el producto ${productId}: ${err?.message ?? err}`));
  }

  async syncStore(sellerId: string): Promise<void> {
    if (!this.client) return;
    try {
      await this.ensureIndex();
      await this.reindexRun;
      const active = (await resolveSellerTerms(this.prisma, sellerId)).canSell;
      if (!active) {
        await this.expectTask(
          this.index.deleteDocuments({ filter: `sellerId = ${JSON.stringify(sellerId)}` }),
          'retirar productos de tienda pausada',
        );
        return;
      }

      let cursor: string | undefined;
      for (;;) {
        const products = await this.prisma.product.findMany({
          where: { ...ACTIVE_PRODUCT, sellerId },
          include: SEARCH_DOCUMENT_INCLUDE,
          orderBy: { id: 'asc' },
          take: BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (!products.length) break;
        await this.expectTask(
          this.index.addDocuments(products.map(toSearchDocument), { primaryKey: PRODUCTS_PRIMARY_KEY }),
          'indexar productos de tienda activa',
        );
        if (products.length < BATCH) break;
        cursor = products[products.length - 1].id;
      }
    } catch (err: any) {
      this.logger.error(`No se pudo sincronizar la tienda ${sellerId}: ${err?.message ?? err}`);
    }
  }

  removeProduct(productId: string): void {
    if (!this.client) return;
    this.index.deleteDocument(productId).catch((err) =>
      this.logger.error(`No se pudo quitar el producto ${productId} del índice: ${err?.message ?? err}`),
    );
  }

  /** Actualización parcial de la popularidad (tras el volcado de vistas). */
  async updateViewCounts(updates: { id: string; viewCount: number }[]) {
    if (!this.client || updates.length === 0) return;
    try {
      const products = await this.prisma.product.findMany({
        where: { ...await this.indexableProducts(), id: { in: updates.map(({ id }) => id) } },
        select: { id: true },
      });
      const ids = new Set(products.map(({ id }) => id));
      const visibleUpdates = updates.filter(({ id }) => ids.has(id));
      if (visibleUpdates.length) await this.index.updateDocuments(visibleUpdates, { primaryKey: PRODUCTS_PRIMARY_KEY });
    } catch (err: any) {
      this.logger.error(`Error actualizando viewCount en MeiliSearch: ${err?.message ?? err}`);
    }
  }

  /**
   * Reindexa todos los productos ACTIVE desde Postgres y ESPERA a que Meili
   * los procese (lanza si alguna tarea falla). Una sola ejecución a la vez.
   */
  reindexAll(): Promise<{ indexed: number; tookMs: number }> {
    if (!this.client) return Promise.reject(new Error('MeiliSearch no está habilitado'));
    if (!this.reindexRun) {
      this.reindexRun = this.doReindex().finally(() => {
        this.reindexRun = null;
      });
    }
    return this.reindexRun;
  }

  private async doReindex() {
    const t0 = Date.now();
    const where = await this.indexableProducts();
    await this.ensureIndex();
    await this.expectTask(this.index.deleteAllDocuments(), 'vaciar índice');
    let indexed = 0;
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.product.findMany({
        where,
        include: SEARCH_DOCUMENT_INCLUDE,
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (rows.length === 0) break;
      await this.expectTask(
        this.index.addDocuments(rows.map((p: any) => toSearchDocument(p)), { primaryKey: PRODUCTS_PRIMARY_KEY }),
        'indexar productos',
      );
      indexed += rows.length;
      cursor = rows[rows.length - 1].id;
      if (rows.length < BATCH) break;
    }
    const tookMs = Date.now() - t0;
    this.logger.log(`Reindexados ${indexed} productos en ${tookMs} ms`);
    return { indexed, tookMs };
  }

  /** Estado del índice para /health. No lanza. */
  private async indexableProducts() {
    const ids = (await pausedStores(this.prisma)).map(({ id }) => id);
    return { ...ACTIVE_PRODUCT, ...(ids.length ? { sellerId: { notIn: ids } } : {}) };
  }

  async status(): Promise<SearchIndexStatus> {
    if (!this.client) return { enabled: false };
    try {
      const [stats, expected] = await Promise.all([
        this.index.getStats(),
        this.indexableProducts().then((where) => this.prisma.product.count({ where })),
      ]);
      const documents = stats.numberOfDocuments;
      const drift = expected === 0 ? documents : Math.abs(documents - expected) / expected;
      const inSync = expected === 0 ? documents === 0 : documents > 0 && drift <= DRIFT_TOLERANCE;
      return { enabled: true, up: true, documents, expected, isIndexing: stats.isIndexing, inSync, reindexing: !!this.reindexRun };
    } catch (err: any) {
      const code = meiliErrorCode(err);
      return { enabled: true, up: false, error: code === 'index_not_found' ? 'El índice no existe todavía' : String(err?.message ?? err) };
    }
  }

  /**
   * La búsqueda en Meili no encontró nada pero Postgres sí: revisa (como mucho
   * cada 5 min) si el índice está desincronizado y, si lo está, lo reindexa en
   * segundo plano (como mucho cada 10 min).
   */
  reportMiss(): void {
    if (!this.client || this.reindexRun) return;
    const now = Date.now();
    if (now - this.lastDriftCheck < 5 * 60_000) return;
    this.lastDriftCheck = now;
    void (async () => {
      const status = await this.status();
      if (!status.enabled || !status.up || status.inSync) return;
      if (now - this.lastAutoReindex < AUTO_REINDEX_COOLDOWN_MS) return;
      this.lastAutoReindex = now;
      this.logger.warn(`Índice desincronizado (${status.documents} de ${status.expected}): reindexando en segundo plano…`);
      await this.reindexAll();
    })().catch((err) => this.logger.error(`Reindexación automática falló: ${err?.message ?? err}`));
  }
}
