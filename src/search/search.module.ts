import { Global, Module } from '@nestjs/common';
import { MeiliSearchService } from './meili-search.service';

/** Índice de búsqueda (MeiliSearch) disponible en toda la app. */
@Global()
@Module({
  providers: [MeiliSearchService],
  exports: [MeiliSearchService],
})
export class SearchModule {}
