import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { AccessStatsService } from '../analytics/access-stats.service';
import { ApiEndpoint, HomeFeaturedResponseDto } from '../swagger';
import { HomeService } from './home.service';
import { HomeFeaturedQueryDto } from './home.dto';

@ApiTags('Home')
@Controller('home')
export class HomeController {
  constructor(
    private readonly home: HomeService,
    private readonly accessStats: AccessStatsService,
  ) {}

  @Get('featured')
  @ApiEndpoint({
    summary: 'Destacados de la portada (productos o tiendas)',
    description:
      'Primero todos los destacados pagados vigentes (`sponsored: true`), luego una selección rotativa de orgánicos ' +
      'de los últimos 7 días (`sponsored: false`). Filtros opcionales por departamento y ciudad. Candidatos cacheados 3 min.',
    validation: true,
  })
  @ApiOkResponse({ type: HomeFeaturedResponseDto })
  featured(@Query() query: HomeFeaturedQueryDto, @Req() req: Request) {
    if (req.headers.authorization === undefined) {
      void this.accessStats.recordGuest(req.ip, req.headers['user-agent']);
    }
    return this.home.getFeatured(query);
  }
}
