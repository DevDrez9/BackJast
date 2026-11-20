import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { ApiEndpoint, RecordViewResponseDto } from '../swagger';
import { AnalyticsService } from './analytics.service';
import { RecordViewDto } from './analytics.dto';

@ApiTags('Analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly jwt: JwtService,
  ) {}

  /** userId del token si viene (el endpoint es público: el token es opcional). */
  private optionalUserId(req: Request): string | undefined {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return undefined;
    try {
      const payload: any = this.jwt.verify(token);
      return payload.temp ? undefined : payload.sub;
    } catch {
      return undefined;
    }
  }

  @Post('views')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiEndpoint({
    summary: 'Registrar una vista (clic) de producto o tienda',
    description:
      'Llamar cada vez que el usuario abre un producto o una tienda. Público (el token es opcional). ' +
      'Se cuenta 1 vista por visitante cada 30 min; las vistas del dueño y sus encargados no cuentan. ' +
      'Las vistas alimentan `viewCount`, `sort=popular` y los destacados de la portada (`GET /home/featured`).',
    validation: true,
    throttle: '60 solicitudes / minuto',
    errors: { 404: ['Producto no encontrado', 'Tienda no encontrada'] },
  })
  @ApiOkResponse({ type: RecordViewResponseDto })
  record(@Body() dto: RecordViewDto, @Req() req: Request) {
    return this.analytics.recordView(dto.type, dto.id, {
      userId: this.optionalUserId(req),
      // Con TRUST_PROXY=true, main.ts configura 'trust proxy' y req.ip ya es la IP real del cliente
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
