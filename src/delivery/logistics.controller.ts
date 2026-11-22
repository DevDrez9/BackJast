import { DeliveryEnabledGuard } from '../config/delivery-enabled.guard';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiCreatedResponse, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { Role, RunType } from '@prisma/client';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsLatitude, IsLongitude, IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiEndpoint } from '../swagger/api-endpoint.decorator';
import { RunsService } from './runs/runs.service';
import { RoutePlannerService } from './runs/route-planner.service';
import { WarehousesService } from './warehouses/warehouses.service';
import { HandoffService } from './handoff/handoff.service';
import { TrackingService } from './tracking/tracking.service';
import { CustodyService } from './custody/custody.service';
import { RoutingService } from './routing/routing.service';
import { ShiftsService } from './shifts/shifts.service';
import { RiderShiftsResponseDto } from './shifts/shifts.dto';
import {
  AddWarehouseStaffDto,
  CreateWarehouseDto,
  DispatchFromWarehouseDto,
  FailStopDto,
  GenerateRunsDto,
  ListRunsQueryDto,
  ReassignRunDto,
  ReceivePackageDto,
  UpdateWarehouseDto,
  WarehouseQueryDto,
} from './warehouses/dto/warehouses.dto';
import { AdminMapQueryDto, LocationBatchDto } from './tracking/tracking.dto';
import { AdminDeliveryMapDto, CustodyEventDto, DeliveryQrDto, DeliveryRunDto, HandoffScanResponseDto, LocationIngestResponseDto, MapsConfigDto, PackageLabelDto, RunActionResponseDto, RunGenerationResultDto, RunPageDto, ShipmentTrackingDto, WarehouseDiscrepanciesDto, WarehouseDispatchResponseDto, WarehouseEntity, WarehouseInventoryDto, WarehouseReceiveResponseDto, WarehouseWithStaffDto } from '../swagger/responses-v4';
import { MessageResponseDto } from '../swagger/responses';

const NOT_RIDER = ['No eres repartidor', 'Tu cuenta de repartidor aún no está verificada', 'Tu cuenta de repartidor está inactiva'];
const NOT_OPERATOR = 'No eres operador de un depósito activo';

export class ScanDto {
  @ApiProperty({ example: 'JP1.k1.AbC...', description: 'Contenido del QR escaneado (etiqueta del paquete o QR de entrega del comprador)' })
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  code: string;

  @ApiPropertyOptional({ example: -16.5 }) @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @ApiPropertyOptional({ example: -68.13 }) @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;
  @ApiPropertyOptional({ format: 'uuid', description: 'Solo admin: depósito en el que recibe' }) @IsOptional() @IsUUID() warehouseId?: string;
}

export class LabelQueryDto {
  @ApiPropertyOptional({ description: 'true = reimprimir: la etiqueta anterior deja de valer' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  reprint?: boolean;
}

export class ForceQueryDto {
  @ApiPropertyOptional({ description: 'Solo admin: generar fuera de la ventana' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  force?: boolean;
}

// ===================================================================== repartidor

@ApiTags('Delivery - rutas (repartidor)')
@Controller('delivery')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.DELIVERY)
export class RiderRunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly tracking: TrackingService,
    private readonly shifts: ShiftsService,
  ) {}

  @Get('me/shifts')
  @ApiOkResponse({ type: RiderShiftsResponseDto })
  @ApiEndpoint({
    summary: 'Mis turnos (horario semanal) y si estoy en turno ahora',
    description:
      'Turnos a los que el admin me asignó, con sus próximas fechas de los siguientes 7 días. `onDuty` = estoy dentro de un turno ahora; ' +
      '`current` = ese turno. Las rutas (recojo / entrega) y los envíos prioritarios se asignan solos al empezar el turno: no se eligen.',
    auth: ['DELIVERY'],
    errors: { 403: NOT_RIDER },
  })
  myShifts(@CurrentUser() user: any) {
    return this.shifts.riderShifts(user.userId);
  }

  @Get('runs')
  @ApiOkResponse({ type: [DeliveryRunDto] })
  @ApiQuery({ name: 'all', required: false, enum: ['true', 'false'], description: 'true = incluye rutas terminadas (máx. 50)' })
  @ApiEndpoint({ summary: 'Mis rutas (activas; ?all=true incluye terminadas)', auth: ['DELIVERY'], errors: { 403: NOT_RIDER } })
  mine(@CurrentUser() user: any, @Query('all') all?: string) {
    return this.runs.listMine(user.userId, all === 'true');
  }

  @Get('runs/:id')
  @ApiOkResponse({ type: DeliveryRunDto })
  @ApiEndpoint({ summary: 'Detalle de mi ruta (paradas en orden, ETA, geometría)', auth: ['DELIVERY'], errors: { 403: [...NOT_RIDER, 'Esta ruta no es tuya'], 404: 'Ruta no encontrada' } })
  detail(@CurrentUser() user: any, @Param('id') id: string) {
    return this.runs.getMine(user.userId, id);
  }

  @Post('runs/:id/start')
  @ApiCreatedResponse({ type: RunActionResponseDto })
  @ApiEndpoint({
    summary: 'Iniciar la ruta',
    description: 'Entrega: debe tener al menos un envío cargado; los no cargados salen de la ruta. Recojo: avisa a las tiendas.',
    auth: ['DELIVERY'],
    errors: { 400: ['La ruta ya fue iniciada o terminó', 'Carga al menos un paquete antes de salir (escanea su etiqueta en el depósito)'], 403: 'Esta ruta no es tuya' },
  })
  start(@CurrentUser() user: any, @Param('id') id: string) {
    return this.runs.start(user.userId, id);
  }

  @Post('runs/:id/stops/:stopId/arrived')
  @ApiCreatedResponse({ type: RunActionResponseDto })
  @ApiEndpoint({ summary: 'Botón "Llegué" (si el GPS falla): avisa a la tienda o al comprador', auth: ['DELIVERY'], errors: { 400: ['La ruta no está en curso', 'La parada ya se cerró'], 404: 'Parada no encontrada' } })
  arrived(@CurrentUser() user: any, @Param('id') id: string, @Param('stopId') stopId: string) {
    return this.runs.stopArrived(user.userId, id, stopId);
  }

  @Post('runs/:id/stops/:stopId/fail')
  @ApiCreatedResponse({ type: RunActionResponseDto })
  @ApiEndpoint({
    summary: 'Recojo fallido en una tienda',
    description: 'Los pedidos no recogidos vuelven al pool de la próxima generación. Para una entrega fallida usa POST /delivery/shipments/:id/fail.',
    auth: ['DELIVERY'],
    validation: true,
    errors: { 400: ['Para una entrega fallida usa POST /delivery/shipments/:id/fail', 'La parada ya se cerró'], 404: 'Parada no encontrada' },
  })
  failStop(@CurrentUser() user: any, @Param('id') id: string, @Param('stopId') stopId: string, @Body() dto: FailStopDto) {
    return this.runs.failPickupStop(user.userId, id, stopId, dto.reason);
  }

  @Post('location')
  @ApiCreatedResponse({ type: LocationIngestResponseDto })
  @ApiEndpoint({
    summary: 'Enviar mi ubicación (respaldo HTTP / lote sin señal)',
    description: 'Lo normal es el evento de socket `riderLocation` cada 5-10 s. Solo se acepta con una ruta activa. Puntos viejos o saltos imposibles se descartan.',
    auth: ['DELIVERY'],
    validation: true,
    errors: { 403: 'No eres repartidor' },
  })
  location(@CurrentUser() user: any, @Body() dto: LocationBatchDto) {
    return this.tracking.ingest(user.userId, dto.points);
  }
}

// ===================================================================== QR / custodia

@ApiTags('Custodia QR')
@Controller()
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
export class HandoffController {
  constructor(
    private readonly handoff: HandoffService,
    private readonly tracking: TrackingService,
    private readonly custody: CustodyService,
  ) {}

  @Post('handoffs/scan')
  @ApiCreatedResponse({
    type: HandoffScanResponseDto,
    description:
      'Campos según `action`: STORE_PICKUP estándar → runId, stopId, stopDone. STORE_PICKUP prioritario → el envío (campos de Shipment) + shipmentPickedUp. ' +
      'WAREHOUSE_RECEIVED → orderId, shipmentId, shelfCode, zone, deliveryStatus, shipmentConsolidated. LOADED_FOR_DELIVERY → runId, stopId, shipmentLoaded. ' +
      'DELIVERED → method, shipment, confirmationDeadline. Todos traen message.',
    example: { action: 'STORE_PICKUP', runId: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70', stopId: '7a2b1c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', stopDone: false, message: 'Pedido recogido' },
  })
  @Roles(Role.DELIVERY, Role.WAREHOUSE_OPERATOR, Role.ADMIN)
  @ApiEndpoint({
    summary: 'Escanear un QR de custodia',
    description:
      'Un solo endpoint; la acción depende de quién escanea y del estado:\n\n' +
      '- Repartidor + etiqueta en su recojo → `STORE_PICKUP`\n' +
      '- Operador del depósito + etiqueta → `WAREHOUSE_RECEIVED` (origen o destino interciudad)\n' +
      '- Repartidor + etiqueta de un envío de su ruta de entrega → `LOADED_FOR_DELIVERY`\n' +
      '- Repartidor + QR de entrega del comprador → `DELIVERED` (escrow a +24 h)\n\n' +
      'Los QR van cifrados y autenticados (AES-256-GCM); el de entrega es de un solo uso y vence en 10 min.',
    auth: ['DELIVERY', 'WAREHOUSE_OPERATOR', 'ADMIN'],
    validation: true,
    errors: {
      400: [
        'Código QR no reconocido',
        'Código QR inválido o alterado',
        'Esta etiqueta fue reemplazada: usa la etiqueta reimpresa',
        'Este QR de entrega ya se usó',
        'El QR de entrega venció: pide al comprador que lo actualice',
      ],
      403: ['Este paquete no está asignado a ti en este momento', 'Este envío no está asignado a ti', 'Acepta la ruta antes de recoger sus paquetes'],
    },
  })
  scan(@CurrentUser() user: any, @Body() dto: ScanDto) {
    return this.handoff.scan(user.userId, user.roles ?? [], dto);
  }

  @Get('orders/:orderId/label')
  @ApiOkResponse({ type: PackageLabelDto })
  @Roles(Role.SELLER, Role.STORE_MANAGER)
  @ApiEndpoint({
    summary: 'Etiqueta QR del paquete (para imprimir)',
    description:
      'La tienda la pega al paquete al dejarlo listo. `labelSvg` es la etiqueta lista para imprimir (300×440) con la franja del COLOR y el código ' +
      'de la zona de entrega (`zone`): el depósito ordena los estantes y el reparto por color. `qrImageBase64` es solo el QR (PNG, negro sobre blanco). ' +
      '`?reprint=true` invalida la etiqueta anterior.',
    auth: ['SELLER', 'STORE_MANAGER'],
    errors: { 400: 'La orden no está pagada o está en disputa', 403: 'No tienes permisos sobre esta orden', 404: 'Orden no encontrada' },
  })
  label(@CurrentUser() user: any, @Param('orderId') orderId: string, @Query() q: LabelQueryDto) {
    return this.handoff.label(user.userId, orderId, !!q.reprint);
  }

  @Get('orders/:orderId/delivery-qr')
  @ApiOkResponse({ type: DeliveryQrDto })
  @ApiEndpoint({
    summary: 'Mi QR de entrega (comprador)',
    description: 'QR dinámico de un solo uso que el repartidor escanea al entregar. Vence en 10 min: pedir uno nuevo si venció. El PIN (GET /orders/:id/delivery-code) sigue de respaldo.',
    auth: true,
    errors: { 400: 'El QR de entrega se genera cuando tu pedido está en camino', 403: 'No tienes permisos', 404: 'Orden no encontrada' },
  })
  deliveryQr(@CurrentUser() user: any, @Param('orderId') orderId: string) {
    return this.handoff.deliveryQr(user.userId, orderId);
  }

  @Get('shipments/:id/tracking')
  @ApiOkResponse({ type: ShipmentTrackingDto })
  @ApiEndpoint({
    summary: 'Rastreo de un envío',
    description:
      'Estado, línea de tiempo de custodia, repartidor (en camino), paradas que faltan, ETA y posición en vivo cuando corresponde: ' +
      'el comprador la ve cuando su entrega es la siguiente parada; la tienda mientras viene a recoger. En vivo por socket: `trackShipment`.',
    auth: true,
    errors: { 403: 'No tienes acceso a este envío', 404: 'Envío no encontrado' },
  })
  trackingOf(@CurrentUser() user: any, @Param('id') id: string) {
    return this.tracking.shipmentTracking(user.userId, user.roles ?? [], id);
  }

  @Get('shipments/:id/custody')
  @ApiOkResponse({ type: [CustodyEventDto] })
  @ApiEndpoint({ summary: 'Historial de custodia del envío', auth: true, errors: { 403: 'No tienes acceso a este envío', 404: 'Envío no encontrado' } })
  async custodyOf(@CurrentUser() user: any, @Param('id') id: string) {
    await this.tracking.assertCanTrack(user.userId, user.roles ?? [], id);
    return this.custody.timeline(id);
  }
}

@ApiTags('Mapas')
@Controller('config')
@UseGuards(DeliveryEnabledGuard)
export class MapsConfigController {
  constructor(private readonly routing: RoutingService) {}

  @Public()
  @Get('maps')
  @ApiOkResponse({ type: MapsConfigDto })
  @ApiEndpoint({ summary: 'Configuración de mapas para el front', description: 'Token PÚBLICO de Mapbox (restringido por URL) y proveedor de rutas activo (MAPBOX o LOCAL).' })
  maps() {
    return this.routing.publicConfig();
  }
}

// ===================================================================== depósito (operador)

@ApiTags('Depósito (operador)')
@Controller('warehouse')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.WAREHOUSE_OPERATOR, Role.ADMIN)
export class WarehouseOperatorController {
  constructor(
    private readonly warehouses: WarehousesService,
    private readonly planner: RoutePlannerService,
    private readonly runs: RunsService,
    private readonly shifts: ShiftsService,
  ) {}

  @Get('me')
  @ApiOkResponse({ type: WarehouseEntity })
  @ApiEndpoint({ summary: 'Mi depósito', auth: ['WAREHOUSE_OPERATOR', 'ADMIN'], errors: { 403: NOT_OPERATOR } })
  me(@CurrentUser() user: any, @Query() q: WarehouseQueryDto) {
    return this.warehouses.operatorWarehouse(user.userId, user.roles ?? [], q.warehouseId);
  }

  @Get('inventory')
  @ApiOkResponse({ type: WarehouseInventoryDto })
  @ApiEndpoint({ summary: 'Inventario por estante (envío) y próximo paso', auth: ['WAREHOUSE_OPERATOR', 'ADMIN'], errors: { 403: NOT_OPERATOR } })
  inventory(@CurrentUser() user: any, @Query() q: WarehouseQueryDto) {
    return this.warehouses.inventory(user.userId, user.roles ?? [], q.warehouseId);
  }

  @Get('discrepancies')
  @ApiOkResponse({ type: WarehouseDiscrepanciesDto })
  @ApiEndpoint({ summary: 'Faltantes: recogidos que no llegaron y transportes atrasados', auth: ['WAREHOUSE_OPERATOR', 'ADMIN'], errors: { 403: NOT_OPERATOR } })
  discrepancies(@CurrentUser() user: any, @Query() q: WarehouseQueryDto) {
    return this.warehouses.discrepancies(user.userId, user.roles ?? [], q.warehouseId);
  }

  @Post('receive')
  @ApiCreatedResponse({ type: WarehouseReceiveResponseDto })
  @ApiEndpoint({
    summary: 'Recepción manual de un paquete (sin QR)',
    description: 'Lo normal es escanear la etiqueta con POST /handoffs/scan. Asigna el estante; con todos los paquetes del envío, el envío queda consolidado.',
    auth: ['WAREHOUSE_OPERATOR', 'ADMIN'],
    validation: true,
    errors: { 400: ['Este paquete no corresponde a este depósito o no está en camino aquí', 'La orden no está pagada o está en disputa'], 403: NOT_OPERATOR, 404: 'Orden no encontrada' },
  })
  receive(@CurrentUser() user: any, @Body() dto: ReceivePackageDto, @Query() q: WarehouseQueryDto) {
    return this.warehouses.receive(user.userId, user.roles ?? [], dto.orderId, 'MANUAL', {}, q.warehouseId);
  }

  @Post('shipments/:id/dispatch')
  @ApiCreatedResponse({ type: WarehouseDispatchResponseDto })
  @ApiEndpoint({
    summary: 'Despachar al transporte interciudad',
    auth: ['WAREHOUSE_OPERATOR', 'ADMIN'],
    validation: true,
    errors: { 400: 'Solo los envíos interciudad se despachan por transporte', 403: [NOT_OPERATOR, 'El envío no sale de este depósito'], 404: 'Envío no encontrado' },
  })
  dispatch(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: DispatchFromWarehouseDto) {
    return this.warehouses.dispatchToCarrier(user.userId, user.roles ?? [], id, dto);
  }

  @Post('runs/generate')
  @ApiQuery({ name: 'warehouseId', required: false, description: 'Solo admin: depósito a generar' })
  @ApiQuery({ name: 'force', required: false, type: Boolean, description: 'Solo admin: generar fuera del horario' })
  @ApiCreatedResponse({ type: RunGenerationResultDto })
  @ApiEndpoint({
    summary: 'Generar rutas ahora (por zona)',
    description:
      'RECOJO en la mañana (`routeWindowStart`–`routeCutoff`, 08:00–13:00): rutas depósito → tiendas → depósito. En el corte se genera sola la última ronda. ' +
      'ENTREGA en la tarde (`deliveryWindowStart`–`deliveryWindowEnd`, 14:00–19:00): al empezar el reparto se generan solas; el operador puede generar más durante la tarde. ' +
      'Las paradas se agrupan por ZONA (una o más rutas por zona) y las entregas se ordenan para llegar dentro del horario de recepción de cada comprador. ' +
      'Sin `types` se generan los tipos que estén en horario. `skipped.outsideReceptionWindow` = envíos cuyo horario ya pasó (salen el próximo reparto).\n\n' +
      'Lo normal es que las rutas las genere el **turno** (`/admin/delivery/shifts`) al empezar. Esta generación manual asigna las rutas a los repartidores ' +
      'del turno de ese tipo que esté en curso en la zona (`assigned`); si no hay turno en curso quedan sin repartidor y el admin las asigna (`PATCH /admin/delivery/runs/:id/rider`).',
    auth: ['WAREHOUSE_OPERATOR', 'ADMIN'],
    validation: true,
    errors: {
      400: [
        'Las rutas de recojo se generan en la mañana: días hábiles de 08:00 a 13:00 (hora de Bolivia). Lo pendiente sale en el corte o el próximo día hábil.',
        'Las rutas de entrega se generan en la tarde: días hábiles de 14:00 a 19:00 (hora de Bolivia).',
        'Fuera de horario: el recojo se rutea en días hábiles de 08:00 a 13:00 y el reparto de 14:00 a 19:00 (hora de Bolivia).',
        'Ya se están generando rutas para este depósito, espera un momento',
      ],
      403: NOT_OPERATOR,
    },
  })
  async generate(@CurrentUser() user: any, @Body() dto: GenerateRunsDto, @Query() q: WarehouseQueryDto & ForceQueryDto) {
    const w = await this.warehouses.operatorWarehouse(user.userId, user.roles ?? [], q.warehouseId);
    const force = !!q.force && (user.roles ?? []).includes(Role.ADMIN);
    const result = await this.planner.generate(w.id, { actorUserId: user.userId, types: dto.types, auto: force });
    // Las rutas van a los repartidores del turno en curso de ese tipo y zona (si no hay, quedan para que el admin las asigne)
    let assigned = 0;
    const created = await this.runs.runTypes(result.runIds);
    for (const type of [RunType.PICKUP, RunType.DELIVERY]) {
      assigned += await this.shifts.assignToOnDutyShift(created.filter((r) => r.type === type).map((r) => r.id), type, w.zone);
    }
    return { ...result, assigned };
  }

  @Get('runs')
  @ApiOkResponse({ type: RunPageDto })
  @ApiEndpoint({ summary: 'Rutas del depósito', auth: ['WAREHOUSE_OPERATOR', 'ADMIN'], validation: true, errors: { 403: NOT_OPERATOR } })
  async runsOf(@CurrentUser() user: any, @Query() q: ListRunsQueryDto) {
    const w = await this.warehouses.operatorWarehouse(user.userId, user.roles ?? [], q.warehouseId);
    return this.runs.adminList({ ...q, warehouseId: w.id });
  }
}

// ===================================================================== admin

@ApiTags('Admin - Depósitos y rutas')
@Controller('admin')
@UseGuards(DeliveryEnabledGuard, JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminLogisticsController {
  constructor(
    private readonly warehouses: WarehousesService,
    private readonly runs: RunsService,
    private readonly tracking: TrackingService,
  ) {}

  @Get('warehouses')
  @ApiOkResponse({ type: [WarehouseWithStaffDto] })
  @ApiEndpoint({ summary: 'Depósitos', auth: ['ADMIN'] })
  list() {
    return this.warehouses.list();
  }

  @Post('warehouses')
  @ApiCreatedResponse({ type: WarehouseEntity })
  @ApiEndpoint({ summary: 'Crear depósito', auth: ['ADMIN'], validation: true, errors: { 400: ['La hora de inicio debe ser anterior al corte', 'Hora inválida (usa HH:mm)'], 409: 'Ya existe un depósito con ese código' } })
  create(@Body() dto: CreateWarehouseDto) {
    return this.warehouses.create(dto);
  }

  @Get('warehouses/:id')
  @ApiOkResponse({ type: WarehouseWithStaffDto })
  @ApiEndpoint({ summary: 'Detalle de un depósito', auth: ['ADMIN'], errors: { 404: 'Depósito no encontrado' } })
  get(@Param('id') id: string) {
    return this.warehouses.get(id);
  }

  @Patch('warehouses/:id')
  @ApiOkResponse({ type: WarehouseEntity })
  @ApiEndpoint({ summary: 'Editar depósito (ventana de rutas, capacidad, ubicación)', auth: ['ADMIN'], validation: true, errors: { 404: 'Depósito no encontrado' } })
  update(@Param('id') id: string, @Body() dto: UpdateWarehouseDto) {
    return this.warehouses.update(id, dto);
  }

  @Post('warehouses/:id/staff')
  @ApiCreatedResponse({ type: WarehouseWithStaffDto })
  @ApiEndpoint({
    summary: 'Agregar operador al depósito',
    description: 'Un usuario existente (`userId`) o uno nuevo (`email`, `phone`, `password`). Recibe el rol WAREHOUSE_OPERATOR.',
    auth: ['ADMIN'],
    validation: true,
    errors: { 400: 'Indica userId o los datos del usuario nuevo (email, phone, password)', 404: ['Depósito no encontrado', 'Usuario no encontrado'], 409: 'El correo o celular ya están registrados' },
  })
  addStaff(@Param('id') id: string, @Body() dto: AddWarehouseStaffDto) {
    return this.warehouses.addStaff(id, dto);
  }

  @Delete('warehouses/:id/staff/:staffId')
  @ApiOkResponse({ type: WarehouseWithStaffDto })
  @ApiEndpoint({ summary: 'Quitar operador', auth: ['ADMIN'], errors: { 404: 'Operador no encontrado' } })
  removeStaff(@Param('id') id: string, @Param('staffId') staffId: string) {
    return this.warehouses.removeStaff(id, staffId);
  }

  @Get('delivery/runs')
  @ApiOkResponse({ type: RunPageDto })
  @ApiEndpoint({ summary: 'Rutas (filtros: depósito, estado, tipo, día)', auth: ['ADMIN'], validation: true })
  runsList(@Query() q: ListRunsQueryDto) {
    return this.runs.adminList(q);
  }

  @Get('delivery/runs/:id')
  @ApiOkResponse({ type: DeliveryRunDto })
  @ApiEndpoint({ summary: 'Detalle de una ruta', auth: ['ADMIN'], errors: { 404: 'Ruta no encontrada' } })
  runDetail(@Param('id') id: string) {
    return this.runs.adminGet(id);
  }

  @Patch('delivery/runs/:id/rider')
  @ApiOkResponse({ type: DeliveryRunDto })
  @ApiEndpoint({ summary: 'Reasignar (o liberar) una ruta que no salió', auth: ['ADMIN'], validation: true, errors: { 400: ['Solo se reasigna una ruta que todavía no salió', 'El repartidor no opera en la zona del depósito'], 404: 'Ruta no encontrada' } })
  reassign(@Param('id') id: string, @Body() dto: ReassignRunDto) {
    return this.runs.adminReassign(id, dto.riderId ?? null);
  }

  @Post('delivery/runs/:id/cancel')
  @ApiCreatedResponse({ type: MessageResponseDto, example: { message: 'Ruta cancelada. Sus pedidos entrarán en la próxima generación.' } })
  @ApiEndpoint({ summary: 'Cancelar una ruta que no salió', auth: ['ADMIN'], errors: { 400: ['Solo se cancela una ruta que todavía no salió', 'La ruta ya tiene paquetes cargados: descárgalos antes de cancelarla'], 404: 'Ruta no encontrada' } })
  cancel(@Param('id') id: string) {
    return this.runs.adminCancel(id);
  }

  @Get('delivery/map')
  @ApiOkResponse({ type: AdminDeliveryMapDto })
  @ApiEndpoint({ summary: 'Mapa: repartidores conectados, rutas abiertas y depósitos', auth: ['ADMIN'], validation: true })
  map(@Query() q: AdminMapQueryDto) {
    return this.tracking.adminMap(q);
  }
}
