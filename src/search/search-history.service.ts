import { ProductAudience } from '@prisma/client';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { interestTerms } from '../lives/live-recommendations.util';

@Injectable()
export class SearchHistoryService {
  private readonly logger = new Logger(SearchHistoryService.name);

  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService) {}

  record(userId?: string | null, query?: string, categoryId?: string, subcategoryId?: string, audience?: ProductAudience) {
    const text = query?.trim() ?? '';
    if (!userId || (!text && !categoryId && !subcategoryId && !audience)) return;
    setImmediate(() => {
      void this.save(userId, text, categoryId, subcategoryId, audience)
        .catch((error: unknown) => this.logger.warn('No se pudo guardar la búsqueda', error));
    });
  }

  private async save(userId: string, query: string, categoryId?: string, subcategoryId?: string, audience?: ProductAudience) {
    if (subcategoryId) {
      const subcategory = await this.prisma.subcategory.findUnique({ where: { id: subcategoryId }, select: { categoryId: true } });
      categoryId = subcategory?.categoryId;
      if (!subcategory) subcategoryId = undefined;
    }
    await this.prisma.searchQuery.create({ data: { userId, query, terms: interestTerms(query), categoryId, subcategoryId, audience } });
    await this.redis.deleteKey(`reco:signals:${userId}`);
  }

  @Cron('0 0 0 1 * *', { timeZone: 'America/La_Paz' })
  async purge() {
    await this.prisma.searchQuery.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 180 * 86_400_000) } } });
  }
}

