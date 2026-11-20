import { Controller, Get, Patch, Param, UseGuards, Query } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { ApiTags, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import {
  ApiEndpoint,
  NotificationPageDto,
  NotificationEntity,
  BatchCountDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Notifications')
@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiEndpoint({
    summary: 'Mis notificaciones NO leídas (paginado)',
    description: 'Usar `total` para el badge. No hay push ni WebSocket de notificaciones: hacer polling (p. ej. cada 30–60 s).',
    auth: true,
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, description: 'Mínimo 1' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, description: '1–50 (por defecto 20)' })
  @ApiOkResponse({ type: NotificationPageDto })
  getUnread(
    @CurrentUser() user: any,
    @Query('page') page: string,
    @Query('limit') limit: string
  ) {
    const p = Math.max(parseInt(page) || 1, 1);
    const l = Math.min(Math.max(parseInt(limit) || 20, 1), 50);
    return this.notificationsService.getUnread(user.userId, p, l);
  }

  @Get('history')
  @ApiEndpoint({
    summary: 'Historial completo de notificaciones (leídas y no leídas)',
    auth: true,
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, description: 'Mínimo 1' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, description: '1–50 (por defecto 20)' })
  @ApiOkResponse({ type: NotificationPageDto })
  getHistory(
    @CurrentUser() user: any,
    @Query('page') page: string,
    @Query('limit') limit: string
  ) {
    const p = Math.max(parseInt(page) || 1, 1);
    const l = Math.min(Math.max(parseInt(limit) || 20, 1), 50);
    return this.notificationsService.getHistory(user.userId, p, l);
  }

  @Patch('read-all')
  @ApiEndpoint({ summary: 'Marcar todas como leídas', auth: true })
  @ApiOkResponse({ type: BatchCountDto })
  markAllAsRead(@CurrentUser() user: any) {
    return this.notificationsService.markAllAsRead(user.userId);
  }

  @Patch(':id/read')
  @ApiEndpoint({
    summary: 'Marcar una notificación como leída',
    auth: true,
    errors: { 404: 'Notificación no encontrada' },
  })
  @ApiOkResponse({ type: NotificationEntity })
  markAsRead(@Param('id') id: string, @CurrentUser() user: any) {
    return this.notificationsService.markAsRead(id, user.userId);
  }
}
