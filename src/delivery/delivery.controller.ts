import { DeliveryEnabledGuard } from '../config/delivery-enabled.guard';
import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiEndpoint, RiderShipmentDto, RiderShipmentActionDto, DeliverShipmentResponseDto } from '../swagger';
import { DeliveryService } from './delivery.service';
import { DeliverShipmentDto, DispatchShipmentDto, FailShipmentDto, ListMyShipmentsQueryDto, PickupStoreDto, RiderEarningsQueryDto } from './dto/delivery-actions.dto';
import { RiderEarningsService } from './rider-earnings.service';
import { RiderEarningsDto } from '../swagger/responses-pedidos';

const NOT_RIDER = ['No eres repartidor', 'Tu cuenta de repartidor aún no está verificada', 'Tu cuenta de repartidor está inactiva'];

@ApiTags('Delivery (repartidores)')
@Controller('delivery')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.DELIVERY)
export class DeliveryController {
  constructor(
    private readonly deliveryService: DeliveryService,
    private readonly riderEarnings: RiderEarningsService,
  ) {}

  @Get('me/earnings')
  @ApiEndpoint({
    summary: 'Mis ganancias / actividad como repartidor',
    description:
      'Misma regla que el reporte del admin (`GET /admin/delivery/report`): envíos **entregados** en el rango en los que participé ' +
      '(recojo y/o entrega), cuántos fueron prioritarios y lo cobrado por delivery en ellos (`fees`, `priorityFees`). ' +
      'Además `failed` (entregas fallidas que registré) y `pickupStops` (recojos en tiendas de mis rutas estándar).\n\n' +
      'El pago al repartidor se hace **fuera de la app** (`paidOutsideApp: true`): `fees` es la referencia de lo cobrado al comprador, ' +
      'no un saldo. `items[]` agrupa por día o semana (lunes) en hora de Bolivia. Por defecto, últimos 30 días.',
    auth: ['DELIVERY'],
    validation: true,
    errors: { 400: ['Rango de fechas inválido', 'El rango máximo es de 366 días'], 403: 'No eres repartidor' },
  })
  @ApiOkResponse({ type: RiderEarningsDto })
  myEarnings(@CurrentUser() user: any, @Query() query: RiderEarningsQueryDto) {
    return this.riderEarnings.getMyEarnings(user.userId, query);
  }

  @Get('shipments')
  @ApiEndpoint({ summary: 'Mis envíos asignados', auth: ['DELIVERY'], validation: true, errors: { 403: NOT_RIDER } })
  @ApiOkResponse({ type: [RiderShipmentDto] })
  mine(@CurrentUser() user: any, @Query() query: ListMyShipmentsQueryDto) {
    return this.deliveryService.listMine(user.userId, query.status);
  }

  @Get('shipments/:id')
  @ApiEndpoint({ summary: 'Detalle de un envío asignado', auth: ['DELIVERY'], errors: { 403: [...NOT_RIDER, 'Este envío no está asignado a ti'], 404: 'Envío no encontrado' } })
  @ApiOkResponse({ type: RiderShipmentDto })
  detail(@CurrentUser() user: any, @Param('id') id: string) {
    return this.deliveryService.getShipment(user.userId, id);
  }

  @Post('orders/:orderId/pickup')
  @ApiEndpoint({
    summary: 'Marcar una orden como recogida en su tienda',
    description: 'Cuando todas las órdenes del envío están recogidas, el envío pasa a PICKED_UP.',
    auth: ['DELIVERY'],
    errors: {
      400: ['El envío no está en etapa de recojo', 'La orden no está pagada o está en disputa', 'La orden ya fue recogida o no está lista'],
      403: [...NOT_RIDER, 'Este envío no está asignado a ti'],
      404: 'Orden no encontrada',
    },
  })
  @ApiCreatedResponse({ type: RiderShipmentActionDto })
  pickup(@CurrentUser() user: any, @Param('orderId') orderId: string) {
    return this.deliveryService.pickupOrder(user.userId, orderId);
  }

  @Post('shipments/:id/pickup')
  @ApiEndpoint({
    summary: 'Recoger todos los pedidos de una tienda del envío',
    description:
      'Marca juntas todas las órdenes pagadas de `sellerId` en este envío (sin `sellerId`: todas las pendientes). ' +
      'Si no queda nada por recoger, el envío pasa a PICKED_UP (`shipmentPickedUp: true`). ' +
      'Responde el envío actualizado + `pickedUpOrderIds`. Idempotente: si ya estaban recogidas responde 201 con `pickedUpOrderIds: []`.',
    auth: ['DELIVERY'],
    validation: true,
    errors: {
      400: ['El envío no está en etapa de recojo', 'Esta tienda no tiene pedidos pagados en el envío'],
      403: [...NOT_RIDER, 'Este envío no está asignado a ti'],
      404: 'Envío no encontrado',
    },
  })
  @ApiCreatedResponse({ type: RiderShipmentActionDto })
  pickupStore(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: PickupStoreDto) {
    return this.deliveryService.pickupSellerOrders(user.userId, id, dto.sellerId);
  }

  @Post('shipments/:id/start')
  @ApiEndpoint({ summary: 'Envío local: salir rumbo al comprador (PICKED_UP → IN_TRANSIT)', auth: ['DELIVERY'], errors: { 400: 'Un envío interciudad se despacha por transporte', 403: NOT_RIDER } })
  @ApiCreatedResponse({ type: RiderShipmentActionDto })
  start(@CurrentUser() user: any, @Param('id') id: string) {
    return this.deliveryService.startTransit(user.userId, id);
  }

  @Post('shipments/:id/dispatch')
  @ApiEndpoint({
    summary: 'Envío interciudad: entregar al transporte (PICKED_UP → WITH_CARRIER)',
    auth: ['DELIVERY'],
    validation: true,
    errors: { 400: 'Solo los envíos interciudad se despachan por transporte', 403: NOT_RIDER },
  })
  @ApiCreatedResponse({ type: RiderShipmentActionDto })
  dispatch(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: DispatchShipmentDto) {
    return this.deliveryService.dispatchToCarrier(user.userId, id, dto);
  }

  @Post('shipments/:id/deliver')
  @ApiEndpoint({
    summary: 'Confirmar la entrega con el PIN del comprador',
    description: 'IN_TRANSIT → DELIVERED. Máximo 5 intentos de PIN. El pago al vendedor se libera 24 h después (si no hay reclamo).',
    auth: ['DELIVERY'],
    validation: true,
    errors: {
      400: ['PIN incorrecto. Intentos restantes: N', 'PIN bloqueado por demasiados intentos. Contacta a soporte.', 'El envío no tiene PIN de entrega'],
      403: [...NOT_RIDER, 'Este envío no está asignado a ti'],
      404: 'Envío no encontrado',
    },
  })
  @ApiCreatedResponse({ type: DeliverShipmentResponseDto })
  deliver(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: DeliverShipmentDto) {
    return this.deliveryService.deliver(user.userId, id, dto);
  }

  @Post('shipments/:id/fail')
  @ApiEndpoint({
    summary: 'Reportar entrega fallida',
    description: 'IN_TRANSIT → FAILED_DELIVERY. Las órdenes pasan a DISPUTED y se abre un ticket de soporte por orden.',
    auth: ['DELIVERY'],
    validation: true,
    errors: { 403: [...NOT_RIDER, 'Este envío no está asignado a ti'], 404: 'Envío no encontrado' },
  })
  @ApiCreatedResponse({ type: RiderShipmentActionDto })
  fail(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: FailShipmentDto) {
    return this.deliveryService.fail(user.userId, id, dto);
  }
}
