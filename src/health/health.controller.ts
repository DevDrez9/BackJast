import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiEndpoint, HealthResponseDto } from '../swagger';
import { positiveIntegerEnv } from '../common/config/positive-integer-env';
import { PrismaService } from '../prisma/prisma.service';
import { RedisHealthIndicator } from './redis.health';
import { MeiliHealthIndicator } from './meili.health';

@ApiTags('Health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  private readonly databaseTimeoutMs = positiveIntegerEnv(process.env.HEALTH_DB_TIMEOUT_MS, 3_000);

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
      () => this.prismaHealth.pingCheck('database', this.prisma).withTimeout(this.databaseTimeoutMs),
      () => this.redisIndicator.pingCheck('redis'),
      () => this.meiliIndicator.check('meilisearch'),
    ]);
  }

  @Get('live')
  @ApiEndpoint({
    summary: 'Health check de vida del proceso',
    description: 'Sin rate limit. Verifica que el proceso responde sin consultar servicios externos.',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['status'],
      properties: { status: { type: 'string', enum: ['ok'] } },
    },
  })
  live() {
    return { status: 'ok' };
  }
}
