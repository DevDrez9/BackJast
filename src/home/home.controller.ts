import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import { ApiEndpoint, HomeFeaturedResponseDto } from '../swagger';
import { HomeService } from './home.service';
import { HomeFeaturedQueryDto } from './home.dto';

@ApiTags('Home')
@Controller('home')
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get('featured')
  @ApiEndpoint({
    summary: 'Destacados de la portada (productos o tiendas)',
    description:
      'Primero los destacados PAGADOS vigentes (`sponsored: true`, rotación diaria si hay más que el límite) y luego los más vistos ' +
      'de los últimos 7 días (`sponsored: false`). Filtros opcionales por departamento y ciudad. Cacheado 5 min.',
    validation: true,
  })
  @ApiOkResponse({ type: HomeFeaturedResponseDto })
  featured(@Query() query: HomeFeaturedQueryDto) {
    return this.home.getFeatured(query);
  }
}
