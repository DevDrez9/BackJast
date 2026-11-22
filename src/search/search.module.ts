import { Global, Module } from '@nestjs/common';
import { SearchHistoryService } from './search-history.service';
import { MeiliSearchService } from './meili-search.service';

/** Índice de búsqueda (MeiliSearch) disponible en toda la app. */
@Global()
@Module({
  providers: [MeiliSearchService, SearchHistoryService],
  exports: [MeiliSearchService, SearchHistoryService],
})
export class SearchModule {}
