import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Cache } from 'cache-manager';

export const HOME_CATALOG_VERSION = 'home:catalog-version';

@Injectable()
export class ProductCacheService {
  private readonly logger = new Logger(ProductCacheService.name);

  constructor(@Inject(CACHE_MANAGER) private readonly cache: Cache, private readonly prisma: PrismaService) {}

  async invalidateStore(sellerId: string): Promise<void> {
    try {
      await Promise.all([
        this.cache.set(HOME_CATALOG_VERSION, randomUUID(), 10 * 60 * 1000),
        this.cache.del(`/stores/${sellerId}`),
        this.prisma.product.findMany({ where: { sellerId }, select: { id: true } })
          .then((products) => this.invalidate(products.map(({ id }) => id))),
      ]);
    } catch (error) {
      this.logger.warn(`No se pudo invalidar el catálogo de la tienda ${sellerId}`, error);
    }
  }

  async invalidate(ids: string[]): Promise<void> {
    await Promise.all([...new Set(ids)].map(async (id) => {
      try {
        await this.cache.del(`/products/${id}`);
      } catch (error) {
        this.logger.warn(`No se pudo invalidar la caché del producto ${id}`, error);
      }
    }));
  }
}
