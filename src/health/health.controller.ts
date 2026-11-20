import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiEndpoint, HealthResponseDto } from '../swagger';
import { PrismaService } from '../prisma/prisma.service';
import { RedisHealthIndicator } from './redis.health';
import { MeiliHealthIndicator } from './meili.health';

@ApiTags('Health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private health: HealthCheckService,
    private prismaHealth: PrismaHealthIndicator,
    private redisIndicator: RedisHealthIndicator,
    private meiliIndicator: MeiliHealthIndicator,
    private prisma: PrismaService,
  ) {}

  @Get()
  @HealthCheck()
  @ApiEndpoint({
    summary: 'Health check (base de datos, Redis y MeiliSearch)',
    description:
      'Sin rate limit. Útil para monitoreo / balanceador. Base de datos o Redis caídos → 503 (status "error"). ' +
      'MeiliSearch caído, vacío o desincronizado → 200 con status "degraded" (la búsqueda sigue funcionando con Postgres). ' +
      '`meilisearch.documents` vs `meilisearch.activeProducts` muestra si el índice está al día.',
  })
  @ApiOkResponse({ type: HealthResponseDto })
  @ApiResponse({ status: 503, description: 'Algún servicio caído (status: "error"; el detalle en error/details)', type: HealthResponseDto })
  check() {
    return this.health.check([
      () => this.prismaHealth.pingCheck('database', this.prisma),
      () => this.redisIndicator.pingCheck('redis'),
      () => this.meiliIndicator.check('meilisearch'),
    ]);
  }
}
