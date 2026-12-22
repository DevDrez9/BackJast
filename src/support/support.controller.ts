import { Controller, Get, Post, Patch, Param, Body, UseGuards, Query } from '@nestjs/common';
import { SupportService } from './support.service';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { ResolveTicketDto } from './dto/resolve-ticket.dto';
import { ListTicketsQueryDto } from './dto/list-tickets.dto';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  SupportTicketEntity,
  AdminStatsDto,
  SupportTicketPageDto,
  AdminSupportTicketPageDto,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Admin & Support')
@Controller('support')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Crear ticket: disputar una orden, reportar contenido o enviar una consulta',
    description:
      '**ORDER**: solo el comprador y con el pago HELD_IN_ESCROW; congela los fondos (orden → DISPUTED). ' +
      '**REVIEW**: el comprador o el vendedor de esa reseña. Solo un ticket abierto por entidad. ' +
      '**USER, PRODUCT, LIVE, VIDEO**: requieren el id de la entidad y un motivo de reporte. Se admite un reporte abierto por usuario y entidad. ' +
      '**GENERAL**: cualquier usuario, sin `relatedEntityId` y con `topic` (ACCOUNT | PAYOUT | RIDER | OTHER); no toca órdenes ni fondos. ' +
      'Máximo 3 consultas GENERAL abiertas por usuario. Soporte la cierra con `PATCH /support/ticket/:id/resolve` (DISMISS o sin acción) y una `resolutionNote` que el usuario ve en «Mis tickets». ' +
      'La evidencia (imageUrls, máx. 10) se sube antes con `POST /storage/upload` (context=documents).',
    auth: true,
    validation: true,
    errors: {
      400: [
        'Ya hay una disputa abierta para esta orden',
        'Solo el comprador puede disputar esta orden mediante este canal',
        'Solo puedes disputar una orden cuyo pago esté retenido (HELD_IN_ESCROW)',
        'La orden ya no está retenida en escrow o cambió concurrentemente',
        'Ya hay un reporte abierto para esta reseña',
        'No tienes permisos para reportar esta reseña',
        'relatedEntityId es obligatorio',
        'Motivo de reporte inválido',
        'No puedes reportarte a ti mismo',
        'Ya reportaste esto; soporte lo está revisando',
        'Ya tienes 3 consultas abiertas. Espera la respuesta de soporte antes de abrir otra.',
      ],
      404: ['Orden no encontrada', 'Reseña no encontrada', 'Usuario no encontrado', 'Producto no encontrado', 'Live no encontrado', 'Video no encontrado'],
    },
  })
  @ApiCreatedResponse({ type: SupportTicketEntity })
  createTicket(@Body() createTicketDto: CreateTicketDto, @CurrentUser() user: any) {
    return this.supportService.createTicket(createTicketDto, user.userId);
  }

  @Get('my-tickets')
  @ApiEndpoint({
    summary: 'Mis tickets (disputas, reportes y consultas que abrí)',
    description:
      'Más recientes primero. Paginado `{ data, total, page, limit }` (page 1 y 50 por página por defecto). ' +
      'Cada ticket trae cómo se resolvió (`resolutionAction`, `resolutionNote`, `refundedAmount`, `resolvedAt`) y, en los PAYMENT, ' +
      '`reference`, `receiptUrl` y `note`.',
    auth: true,
    validation: true,
  })
  @ApiOkResponse({ type: SupportTicketPageDto })
  getMyTickets(@CurrentUser() user: any, @Query() query: ListTicketsQueryDto) {
    return this.supportService.getTickets(query, user.userId);
  }

  @Get('tickets')
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Listar tickets',
    description:
      'Más recientes primero. Filtros opcionales `status` y `entityType`. Paginado `{ data, total, page, limit }` (page 1 y 50 por página por defecto). ' +
      'Cada ticket trae `related { sellerId, storeName, amount, buyerEmail, title }` según su tipo (incluye datos del usuario reportado o el título del producto o live) para listar sin pedir el detalle.',
    auth: ['ADMIN'],
    validation: true,
  })
  @ApiOkResponse({ type: AdminSupportTicketPageDto })
  getAllTickets(@Query() query: ListTicketsQueryDto) {
    return this.supportService.getTickets(query, undefined, true);
  }

  @Patch('ticket/:id/resolve')
  @Roles(Role.ADMIN)
  @ApiEndpoint({
    summary: 'Resolver ticket (y ejecutar la acción sobre la orden/reseña)',
    description:
      'Solo tickets OPEN. Las consultas GENERAL solo se cierran (DISMISS o sin acción) con `resolutionNote`. Acciones: REFUND_BUYER (reembolso total por la pasarela, orden → REFUNDED, stock repuesto), ' +
      'PARTIAL_REFUND (devuelve amountToRefund y libera el resto al vendedor), RELEASE_TO_SELLER (inicia el payout), ' +
      'REMOVE_REVIEW (oculta la reseña), DISMISS o sin acción (solo cierra). Si la acción falla, el ticket vuelve a OPEN.',
    auth: ['ADMIN'],
    validation: true,
    errors: {
      400: [
        'El monto de devolución parcial debe ser mayor a 0 y menor al total de la orden',
        'Las consultas GENERAL se cierran con una nota (DISMISS o sin acción)',
        '{mensaje de error de la pasarela de pagos}',
      ],
      404: 'Ticket no encontrado',
      409: 'El ticket ya fue resuelto, cerrado o está siendo procesado por otro agente',
      500: ['No se pudo procesar la devolución de fondos', 'Internal server error'],
    },
  })
  @ApiOkResponse({ type: SupportTicketEntity })
  resolveTicket(
    @Param('id') id: string,
    @Body() resolveDto: ResolveTicketDto,
    @CurrentUser() user: any
  ) {
    return this.supportService.resolveTicket(id, user.userId, resolveDto);
  }

  @Get('stats')
  @Roles(Role.ADMIN)
  @ApiEndpoint({ summary: 'Estadísticas del dashboard', auth: ['ADMIN'] })
  @ApiOkResponse({ type: AdminStatsDto })
  getAdminStats() {
    return this.supportService.getAdminStats();
  }
}
