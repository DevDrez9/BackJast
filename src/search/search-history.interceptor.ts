import { ProductAudience } from '@prisma/client';
import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { SearchHistoryService } from './search-history.service';

type SearchRequest = {
  user?: { userId: string } | null;
  query: Record<string, unknown>;
};

@Injectable()
export class SearchHistoryInterceptor implements NestInterceptor {
  constructor(private readonly searchHistory: SearchHistoryService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const { user, query: { q, categoryId, subcategoryId, audience } } = context.switchToHttp().getRequest<SearchRequest>();
    // Los pipes todavía no corrieron. Express puede entregar valores no escalares.
    try {
      void Promise.resolve(this.searchHistory.record(
        user?.userId,
        typeof q === 'string' ? q : undefined,
        typeof categoryId === 'string' ? categoryId : undefined,
        typeof subcategoryId === 'string' ? subcategoryId : undefined,
        ...(Object.values(ProductAudience).includes(audience as ProductAudience) ? [audience as ProductAudience] : []),
      )).catch(() => undefined);
    } catch {
      // El historial no debe impedir la búsqueda.
    }
    return next.handle();
  }
}
