import { DeliveryEnabledGuard } from '../config/delivery-enabled.guard';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import {
  ApiEndpoint,
  AdminRiderDto,
  DeliveryRateEntity,
  IntercityRateEntity,
  AdminShipmentListDto,
  AdminShipmentActionDto,
  DeliveryReportDto,
  MessageResponseDto,
} from '../swagger';
import { DeliveryAdminService } from './delivery-admin.service';
import { CarrierPickupService } from './carrier-pickup.service';
import { CarrierArrivedDto, CarrierCollectedDto } from './dto/carrier-pickup.dto';
import {
  AdminFailShipmentDto,
  AssignShipmentDto,
  CreateRiderDto,
  DeliveryReportQueryDto,
  ListRidersQueryDto,
  ListShipmentsQueryDto,
  UpdateRiderDto,
  UpsertDeliveryRateDto,
  UpsertIntercityRateDto,
} from './dto/delivery-admin.dto';

@ApiTags('Admin - Delivery')
@Controller('admin/delivery')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class DeliveryAdminController {
  constructor(
    private readonly service: DeliveryAdminService,
    private readonly carrier: CarrierPickupService,
  ) {}

  // Repartidores
  @Post('riders')
  @ApiEndpoint({ summary: 'Crear cuenta de repartidor (verificada)', auth: ['ADMIN'], validation: true, errors: { 409: 'El correo o celular ya están registrados' } })
  @ApiCreatedResponse({ type: AdminRiderDto })
  createRider(@Body() dto: CreateRiderDto) {
    return this.service.createRider(dto);
  }

  @Get('riders')
  @ApiEndpoint({ summary: 'Listar repartidores', description: '`pending=true` solo los no verificados; sin `pending`, todos.', auth: ['ADMIN'], validation: true })
  @ApiOkResponse({ type: [AdminRiderDto] })
  listRiders(@Query() query: ListRidersQueryDto) {
    return this.service.listRiders(query.pending === true);
  }

  @Patch('riders/:id')
  @ApiEndpoint({ summary: 'Verificar / activar / editar repartidor', description: '`id` = DeliveryProfile.id', auth: ['ADMIN'], validation: true, errors: { 404: 'Repartidor no encontrado' } })
  @ApiOkResponse({ type: AdminRiderDto })
  updateRider(@Param('id') id: string, @Body() dto: UpdateRiderDto) {
    return this.service.updateRider(id, dto);
  }

  // Tarifas
  @Get('rates')
  @ApiEndpoint({ summary: 'Tarifas fijas de delivery', auth: ['ADMIN'] })
  @ApiOkResponse({ type: [DeliveryRateEntity] })
  listRates() {
    return this.service.listDeliveryRates();
  }

  @Post('rates')
  @ApiEndpoint({
    summary: 'Crear o actualizar tarifa fija de delivery',
    description:
      'Sin department/city = tarifa general; con department = por departamento; con city = por ciudad. Gana la más específica.\n\n' +
      '`priorityFee` = tarifa del delivery prioritario de esa misma tarifa (se cobra en vez de `fee` cuando el comprador elige PRIORITY; ' +
      'solo envíos locales). `null` = sin prioritario; omitirlo al actualizar conserva el valor actual. No puede ser menor que `fee`.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: ['Para una tarifa por ciudad indica también el departamento', 'La tarifa prioritaria no puede ser menor que la tarifa normal'] },
  })
  @ApiCreatedResponse({ type: DeliveryRateEntity })
  upsertRate(@Body() dto: UpsertDeliveryRateDto) {
    return this.service.upsertDeliveryRate(dto);
  }

  @Delete('rates/:id')
  @ApiEndpoint({ summary: 'Eliminar tarifa de delivery', auth: ['ADMIN'], errors: { 404: 'Tarifa no encontrada' } })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Tarifa eliminada' } })
  deleteRate(@Param('id') id: string) {
    return this.service.deleteDeliveryRate(id);
  }

  @Get('intercity-rates')
  @ApiEndpoint({ summary: 'Recargos interciudad', auth: ['ADMIN'] })
  @ApiOkResponse({ type: [IntercityRateEntity] })
  listIntercity() {
    return this.service.listIntercityRates();
  }

  @Post('intercity-rates')
  @ApiEndpoint({ summary: 'Crear o actualizar recargo interciudad (envío + delivery extra)', auth: ['ADMIN'], validation: true })
  @ApiCreatedResponse({ type: IntercityRateEntity })
  upsertIntercity(@Body() dto: UpsertIntercityRateDto) {
    return this.service.upsertIntercityRate(dto);
  }

  @Delete('intercity-rates/:id')
  @ApiEndpoint({ summary: 'Eliminar recargo interciudad', auth: ['ADMIN'], errors: { 404: 'Tarifa no encontrada' } })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Tarifa eliminada' } })
  deleteIntercity(@Param('id') id: string) {
    return this.service.deleteIntercityRate(id);
  }

  // Envíos
  @Get('shipments')
  @ApiEndpoint({
    summary: 'Listar envíos',
    description: 'Paginado. Cada envío tiene el formato del repartidor (órdenes con tienda y su zona/pin de recojo) más `pickupRider` / `dropoffRider` y `buyerName`. Excluye los checkouts sin pagar.',
    auth: ['ADMIN'],
    validation: true,
  })
  @ApiOkResponse({ type: AdminShipmentListDto })
  listShipments(@Query() query: ListShipmentsQueryDto) {
    return this.service.listShipments(query);
  }

  @Patch('shipments/:id/assign')
  @ApiEndpoint({ summary: 'Asignar / reasignar repartidor', auth: ['ADMIN'], validation: true, errors: { 404: 'Envío no encontrado' } })
  @ApiOkResponse({ type: AdminShipmentActionDto })
  assign(@Param('id') id: string, @Body() dto: AssignShipmentDto) {
    return this.service.assign(id, dto);
  }

  @Post('shipments/:id/arrived')
  @ApiEndpoint({
    summary: 'Interciudad: llegó a la ciudad destino (WITH_CARRIER → AT_DEST_CITY)',
    description: 'Ciudad sin delivery (`carrierPickup: true`): mandar `carrierOffice` (dirección de la oficina de la transportadora). Al comprador le llega dónde recogerlo.',
    auth: ['ADMIN'],
    errors: { 404: 'Envío no encontrado' },
  })
  @ApiCreatedResponse({ type: AdminShipmentActionDto })
  arrived(@Param('id') id: string, @Body() dto: CarrierArrivedDto) {
    return this.service.markArrived(id, dto ?? {});
  }

  @Post('shipments/:id/collected')
  @ApiEndpoint({
    summary: 'Ciudad sin delivery: el comprador ya lo recogió en la transportadora (AT_DEST_CITY → DELIVERED)',
    description: 'Solo envíos con `carrierPickup: true`. Desde aquí corren las 24 h para reclamar antes de pagar a la tienda.',
    auth: ['ADMIN'],
    errors: { 400: ['Este envío se entrega a domicilio con PIN o QR', 'El envío todavía no llegó a la oficina de la transportadora'], 404: 'Envío no encontrado' },
  })
  collected(@Param('id') id: string, @Body() dto: CarrierCollectedDto, @CurrentUser() user: any) {
    return this.carrier.adminCollected(user.userId, id, dto?.note);
  }

  @Post('shipments/:id/fail')
  @ApiEndpoint({ summary: 'Marcar envío como fallido', auth: ['ADMIN'], validation: true })
  @ApiCreatedResponse({ type: AdminShipmentActionDto })
  fail(@Param('id') id: string, @Body() dto: AdminFailShipmentDto, @CurrentUser() user: any) {
    return this.service.fail(id, dto.reason, user.userId);
  }

  @Post('shipments/:id/retry')
  @ApiEndpoint({ summary: 'Reintentar entrega tras una falla', auth: ['ADMIN'] })
  @ApiCreatedResponse({ type: AdminShipmentActionDto })
  retry(@Param('id') id: string, @CurrentUser() user: any) {
    return this.service.retry(id, user.userId);
  }

  @Post('shipments/:id/return')
  @ApiEndpoint({ summary: 'Devolver envío a la tienda tras una falla', auth: ['ADMIN'] })
  @ApiCreatedResponse({ type: AdminShipmentActionDto })
  returnToStore(@Param('id') id: string) {
    return this.service.returnToStore(id);
  }

  @Get('report')
  @ApiEndpoint({
    summary: 'Reporte de entregas por repartidor (para liquidar fuera de la app)',
    description:
      '`byDeliveryType` separa envíos y cobros de delivery normal y prioritario; en cada repartidor, `priorityDeliveries` y `priorityFees`.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: 'Rango de fechas inválido' },
  })
  @ApiOkResponse({ type: DeliveryReportDto })
  report(@Query() query: DeliveryReportQueryDto) {
    return this.service.report(query.from, query.to);
  }
}
