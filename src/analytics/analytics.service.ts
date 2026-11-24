import { assertStoreVisible } from '../plans/store-availability';
import { Injectable, Logger, NotFoundException, OnModuleDestroy, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, ViewTarget } from '@prisma/client';
import { createHash } from 'crypto';
import { default as Redis } from 'ioredis';
import { PrismaService } from '../prisma/prisma.service';
import { ProductsService } from '../products/products.service';
import { findStoreForUser } from '../common/utils/store-access.util';

/** Ventana de deduplicación: el mismo visitante cuenta 1 vista cada 30 min. */
export const VIEW_DEDUPE_SECONDS = 30 * 60;
export const PENDING_KEY = 'views:pending';

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Día (en hora de Bolivia) como Date a medianoche UTC, para la columna @db.Date. */
export function viewDay(date = new Date()): Date {
  return new Date(`${dayFormatter.format(date)}T00:00:00.000Z`);
}

export interface Viewer {
  userId?: string;
  ip?: string;
  userAgent?: string;
}

/**
 * Conteo de vistas por clic en productos y tiendas.
 * 1. POST /analytics/views → dedupe en Redis por visitante (SET NX EX) y suma
 *    en un hash pendiente (HINCRBY). No toca Postgres en cada clic.
 * 2. Cada 5 min el job vuelca el hash a ViewDaily (por día) y a viewCount.
 * Si Redis no está disponible, se escribe directo en Postgres (sin dedupe).
 */
@Injectable()
export class AnalyticsService implements OnModuleDestroy {
  private readonly logger = new Logger(AnalyticsService.name);
  private readonly redis: Redis;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly products?: ProductsService,
    @Optional() redis?: Redis,
  ) {
    this.redis =
      redis ??
      new Redis({
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        password: process.env.REDIS_PASSWORD,
        lazyConnect: true,
        maxRetriesPerRequest: 1,
      });
    this.redis.on?.('error', (err) => this.logger.warn(`Redis analytics: ${err.message}`));
  }

  onModuleDestroy() {
    this.redis.disconnect?.();
  }

  private visitorKey(viewer: Viewer): string {
    if (viewer.userId) return `u:${viewer.userId}`;
    return `a:${createHash('sha1').update(`${viewer.ip ?? ''}|${viewer.userAgent ?? ''}`).digest('hex').slice(0, 16)}`;
  }

  /** Dueño de la tienda del objetivo (para no contar sus propias vistas). */
  private async targetSellerId(type: ViewTarget, id: string): Promise<string> {
    if (type === ViewTarget.PRODUCT) {
      const p = await this.prisma.product.findUnique({ where: { id }, select: { sellerId: true, status: true, deletedAt: true } });
      if (!p || p.deletedAt || p.status !== 'ACTIVE') throw new NotFoundException('Producto no encontrado');
      return p.sellerId;
    }
    const s = await this.prisma.sellerProfile.findUnique({ where: { id }, select: { id: true, deletedAt: true } });
    if (!s || s.deletedAt) throw new NotFoundException('Tienda no encontrada');
    return s.id;
  }

  async recordView(type: ViewTarget, id: string, viewer: Viewer): Promise<{ counted: boolean }> {
    const sellerId = await this.targetSellerId(type, id);
    await assertStoreVisible(this.prisma, sellerId);

    if (viewer.userId) {
      const store = await findStoreForUser(this.prisma, viewer.userId);
      if (store?.sellerId === sellerId) return { counted: false }; // dueño o encargado
    }

    try {
      const first = await this.redis.set(`view:${type}:${id}:${this.visitorKey(viewer)}`, '1', 'EX', VIEW_DEDUPE_SECONDS, 'NX');
      if (first !== 'OK') return { counted: false };
      await this.redis.hincrby(PENDING_KEY, `${type}:${id}`, 1);
      return { counted: true };
    } catch (err: any) {
      this.logger.warn(`Redis no disponible, se registra la vista directo en BD: ${err.message}`);
      await this.persist([{ type, id, views: 1 }]);
      return { counted: true };
    }
  }

  /** Vuelca las vistas pendientes de Redis a Postgres (atómico con RENAME). */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async flush(): Promise<number> {
    const processing = `${PENDING_KEY}:flushing:${Date.now()}`;
    let entries: Record<string, string>;
    try {
      await this.redis.rename(PENDING_KEY, processing);
    } catch {
      return 0; // no hay vistas pendientes (la clave no existe) o Redis caído
    }
    try {
      entries = await this.redis.hgetall(processing);
    } catch (err: any) {
      this.logger.error(`No se pudieron leer las vistas pendientes (${processing})`, err.message);
      return 0;
    }

    const items = Object.entries(entries)
      .map(([key, value]) => {
        const [type, id] = key.split(':') as [ViewTarget, string];
        return { type, id, views: Number(value) || 0 };
      })
      .filter((i) => i.views > 0 && (i.type === 'PRODUCT' || i.type === 'STORE'));

    await this.persist(items);
    await this.redis.del(processing).catch(() => undefined);
    return items.reduce((a, i) => a + i.views, 0);
  }

  private async persist(items: { type: ViewTarget; id: string; views: number }[]) {
    if (items.length === 0) return;
    const day = viewDay();
    const productUpdates: { id: string; viewCount: number }[] = [];

    for (const item of items) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.viewDaily.upsert({
            where: { targetType_targetId_day: { targetType: item.type, targetId: item.id, day } },
            create: { targetType: item.type, targetId: item.id, day, views: item.views },
            update: { views: { increment: item.views } },
          });
          if (item.type === ViewTarget.PRODUCT) {
            const p = await tx.product.update({ where: { id: item.id }, data: { viewCount: { increment: item.views } }, select: { id: true, viewCount: true } });
            productUpdates.push(p);
          } else {
            await tx.sellerProfile.update({ where: { id: item.id }, data: { viewCount: { increment: item.views } } });
          }
        });
      } catch (err: any) {
        // P2025: el producto/tienda fue borrado entre el clic y el volcado
        if (err.code !== 'P2025') this.logger.error(`No se pudo guardar las vistas de ${item.type}:${item.id}`, err.message);
      }
    }

    await this.products?.syncViewCounts(productUpdates);
  }

  /**
   * Ranking por vistas en los últimos `days` días (ViewDaily). Devuelve ids
   * ordenados de más a menos vistos.
   */
  async topByViews(type: ViewTarget, days: number, take: number): Promise<{ id: string; views: number }[]> {
    const since = viewDay(new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000));
    const groups = await this.prisma.viewDaily.groupBy({
      by: ['targetId'],
      where: { targetType: type, day: { gte: since } },
      _sum: { views: true },
      orderBy: { _sum: { views: 'desc' } },
      take,
    });
    return groups.map((g) => ({ id: g.targetId, views: g._sum.views ?? 0 }));
  }
}
