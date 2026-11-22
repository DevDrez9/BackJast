import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Cache } from 'cache-manager';

@Injectable()
export class ProductCacheService {
  private readonly logger = new Logger(ProductCacheService.name);

  constructor(@Inject(CACHE_MANAGER) private readonly cache: Cache) {}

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
