import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BillingPeriod,
  BolivianDepartment,
  CustodyEventType,
  DeliveryStatus,
  DeliveryType,
  FeaturedCreditStatus,
  HandoffMethod,
  IdentityPurpose,
  IdentityStatus,
  IntentStatus,
  PaymentStatus,
  PlacementStatus,
  RiderApplicationStatus,
  RiderType,
  RunStatus,
  RunType,
  SellerSubscriptionStatus,
  StopStatus,
  StopType,
} from '@prisma/client';
import { DeliveryZoneViewEntity, PlanBenefitDto, ShipmentEntity, SubscriptionPlanEntity } from './entities';
import { QrDataDto, SellerTermsDto } from './responses';
import { FeaturedPlacementEntity } from './responses-front';

/**
 * Respuestas de los módulos de v4 (2026-10-13/14): rutas, depósito, custodia
 * QR, rastreo, zonas de reparto, planes y suscripciones, premios de destacado,
 * verificación de identidad y registro de repartidores.
 *
 * Igual que el resto de los esquemas: SOLO documentación, reflejan lo que
 * devuelve cada servicio. Decimal → string, DateTime → string ISO-8601,
 * campos opcionales → null (presentes en el JSON).
 */

const UUID = '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70';
const DATE = '2026-10-14T18:00:00.000Z';
const LAT = { type: String, example: '-16.510300', description: 'Decimal(9,6) serializado como string' };
const LNG = { type: String, example: '-68.126700', description: 'Decimal(9,6) serializado como string' };
const NULL_DATE = { type: String, format: 'date-time', nullable: true, example: null };
const NULL_STR = { type: String, nullable: true, example: null };
const NULL_INT = { type: Number, nullable: true, example: null };

// ═════════════════════════════════════════════ Zonas de reparto ═════════════════════════════════════════════

export class DeliveryZoneDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) department: BolivianDepartment;
  @ApiProperty({ example: 'La Paz', description: 'Ciudad canónica' }) city: string;
  @ApiProperty({ example: 'LA_PAZ:la paz el alto', description: 'Área de reparto (La Paz y El Alto comparten área): decide el depósito' }) area: string;
  @ApiProperty({ example: 'Sopocachi' }) name: string;
  @ApiProperty({ example: 'SOP', description: 'Código corto (1–6), se imprime en la etiqueta y en el estante' }) code: string;
  @ApiProperty({ example: '#E53935', description: 'Color de la zona (#RRGGBB). No se repite entre zonas activas del mismo área' }) color: string;
  @ApiProperty({ example: '#FFFFFF', enum: ['#000000', '#FFFFFF'], description: 'Texto legible sobre `color`' }) textColor: string;
  @ApiProperty({ example: 0 }) sortOrder: number;
}

class ZoneUsageCountDto {
  @ApiProperty({ example: 12, description: 'Direcciones de compradores que usan la zona' }) addresses: number;
  @ApiProperty({ example: 3, description: 'Tiendas que recogen en la zona' }) stores: number;
}

export class AdminDeliveryZoneDto extends DeliveryZoneDto {
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiPropertyOptional({ type: () => ZoneUsageCountDto, description: 'Solo en el listado' }) _count?: ZoneUsageCountDto;
}

// ═════════════════════════════════════════════ Depósitos ═════════════════════════════════════════════

export class WarehouseEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'LPZ', description: 'Código corto: va en el código de estante' }) code: string;
  @ApiProperty({ example: 'Depósito La Paz' }) name: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) department: BolivianDepartment;
  @ApiProperty({ example: 'La Paz' }) city: string;
  @ApiProperty({ example: 'LA_PAZ:la paz el alto', description: 'Área de reparto que atiende' }) zone: string;
  @ApiProperty({ example: 'Av. 6 de Agosto 2000' }) address: string;
  @ApiProperty(LAT) lat: string;
  @ApiProperty(LNG) lng: string;
  @ApiProperty(NULL_STR) phone: string | null;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: '08:00', description: 'Inicio del recojo (mañana), hora de Bolivia' }) routeWindowStart: string;
  @ApiProperty({ example: '13:00', description: 'Corte del recojo: a esta hora se genera la última ronda' }) routeCutoff: string;
  @ApiProperty({ example: '14:00', description: 'Inicio del reparto (tarde): se generan solas las rutas de entrega' }) deliveryWindowStart: string;
  @ApiProperty({ example: '19:00' }) deliveryWindowEnd: string;
  @ApiProperty({ type: [Number], example: [1, 2, 3, 4, 5, 6], description: '1 = lunes … 7 = domingo' }) workDays: number[];
  @ApiProperty({ example: 10 }) maxStopsPerRun: number;
  @ApiProperty({ example: 30 }) maxPackagesPerRun: number;
  @ApiProperty(NULL_DATE) lastAutoRoutedOn: string | null;
  @ApiProperty(NULL_DATE) lastAutoDeliveryRoutedOn: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

class WarehouseStaffUserDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'deposito@jota.test' }) email: string;
  @ApiProperty({ type: String, nullable: true, example: 'Operador Depósito' }) displayName: string | null;
  @ApiPropertyOptional({ example: '70000000', description: 'Solo en el detalle' }) phone?: string;
}

class WarehouseStaffDto {
  @ApiProperty({ example: UUID, description: 'WarehouseStaff.id (para quitarlo)' }) id: string;
  @ApiPropertyOptional({ example: true, description: 'Solo en el detalle (el listado trae solo los activos)' }) isActive?: boolean;
  @ApiProperty({ type: () => WarehouseStaffUserDto }) user: WarehouseStaffUserDto;
}

export class WarehouseWithStaffDto extends WarehouseEntity {
  @ApiProperty({ type: () => [WarehouseStaffDto] }) staff: WarehouseStaffDto[];
}

class WarehouseRefDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'LPZ' }) code: string;
  @ApiProperty({ example: 'Depósito La Paz' }) name: string;
}

class InventoryShipmentDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: DeliveryStatus, example: 'AT_WAREHOUSE' }) status: DeliveryStatus;
  @ApiProperty({ example: false }) isIntercity: boolean;
  @ApiProperty({ example: 'La Paz' }) destCity: string;
  @ApiProperty(NULL_STR) originWarehouseId: string | null;
  @ApiProperty(NULL_STR) destWarehouseId: string | null;
  @ApiProperty(NULL_DATE) estimatedDispatchDate: string | null;
  @ApiProperty({ type: String, nullable: true, example: '15:00' }) receptionFrom: string | null;
  @ApiProperty({ type: String, nullable: true, example: '18:00' }) receptionTo: string | null;
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true }) dropoffZone: DeliveryZoneViewEntity | null;
}

class InventoryPackageProductDto {
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiProperty({ example: { storeName: 'Tienda Don Pepe' } }) seller: { storeName: string };
}

class InventoryPackageDto {
  @ApiProperty({ example: UUID, description: 'OrderTicket.id (un paquete = una orden)' }) id: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty(NULL_STR) size: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'LPZ-SOP-1A2B3C' }) shelfCode: string | null;
  @ApiProperty(NULL_DATE) receivedAtWarehouseAt: string | null;
  @ApiProperty({ enum: DeliveryStatus, example: 'AT_WAREHOUSE' }) deliveryStatus: DeliveryStatus;
  @ApiProperty({ type: () => InventoryPackageProductDto }) product: InventoryPackageProductDto;
  @ApiProperty({ type: () => InventoryShipmentDto }) shipment: InventoryShipmentDto;
}

class InventoryEntryDto {
  @ApiProperty({ type: () => InventoryShipmentDto }) shipment: InventoryShipmentDto;
  @ApiProperty({ type: String, nullable: true, example: 'LPZ-SOP-1A2B3C', description: 'Estante del envío' }) shelfCode: string | null;
  @ApiProperty({ type: () => [InventoryPackageDto] }) packages: InventoryPackageDto[];
  @ApiProperty({
    enum: ['DISPATCH_TO_CARRIER', 'DELIVERY_RUN', 'WAITING_PACKAGES'],
    example: 'DELIVERY_RUN',
    description: 'Qué sigue: despachar al transporte (interciudad), esperar la ruta de entrega, o esperar paquetes que faltan del mismo envío',
  })
  nextStep: string;
}

class InventoryZoneDto {
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true, description: 'null = envíos sin zona (direcciones viejas)' }) zone: DeliveryZoneViewEntity | null;
  @ApiProperty({ example: 4 }) shipments: number;
  @ApiProperty({ example: 9 }) packages: number;
}

export class WarehouseInventoryDto {
  @ApiProperty({ type: () => WarehouseRefDto }) warehouse: WarehouseRefDto;
  @ApiProperty({ type: () => [InventoryZoneDto], description: 'Resumen por zona/color, ordenado por nombre' }) zones: InventoryZoneDto[];
  @ApiProperty({ type: () => [InventoryEntryDto], description: 'Un elemento por envío, con sus paquetes y su estante' }) shipments: InventoryEntryDto[];
  @ApiProperty({ example: 9, description: 'Total de paquetes en el depósito' }) packages: number;
}

class DiscrepancyRiderDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: { displayName: 'Carlos Mamani', phone: '70000000' } }) user: { displayName: string | null; phone: string };
}

class DiscrepancyNotReceivedDto {
  @ApiProperty({ example: UUID, description: 'OrderTicket.id' }) id: string;
  @ApiProperty({ example: DATE }) pickedUpAt: string;
  @ApiProperty({ type: () => InventoryPackageProductDto }) product: InventoryPackageProductDto;
  @ApiProperty({
    nullable: true,
    example: { runId: UUID, run: { rider: { id: UUID, user: { displayName: 'Carlos Mamani', phone: '70000000' } } } },
    description: 'Ruta de recojo y repartidor que lo levantó',
  })
  pickupStop: { runId: string; run: { rider: DiscrepancyRiderDto | null } } | null;
}

class DiscrepancyCarrierLateDto {
  @ApiProperty({ example: UUID, description: 'Shipment.id' }) id: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE }) dispatchedAt: string | null;
  @ApiProperty({ example: 2 }) estimatedDays: number;
  @ApiProperty({ type: String, nullable: true, example: 'Trans Copacabana' }) carrierName: string | null;
  @ApiProperty(NULL_STR) carrierTrackingCode: string | null;
}

export class WarehouseDiscrepanciesDto {
  @ApiProperty({ example: { id: UUID, code: 'LPZ' } }) warehouse: { id: string; code: string };
  @ApiProperty({ type: () => [DiscrepancyNotReceivedDto], description: 'Recogidos hace más de WAREHOUSE_MISSING_HOURS (6 h) y no recibidos en el depósito' })
  notReceived: DiscrepancyNotReceivedDto[];
  @ApiProperty({ type: () => [DiscrepancyCarrierLateDto], description: 'Interciudad con el transporte más de estimatedDays + 1 días' })
  carrierLate: DiscrepancyCarrierLateDto[];
}

export class WarehouseReceiveResponseDto {
  @ApiProperty({ example: UUID }) orderId: string;
  @ApiProperty({ example: UUID }) shipmentId: string;
  @ApiProperty({ example: 'LPZ-SOP-1A2B3C', description: 'Estante: CODIGO_DEPOSITO-CODIGO_ZONA-XXXXXX' }) shelfCode: string;
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true, description: 'Zona de entrega (color para separar el paquete)' }) zone: DeliveryZoneViewEntity | null;
  @ApiProperty({ enum: ['AT_WAREHOUSE', 'AT_DEST_CITY'], example: 'AT_WAREHOUSE' }) deliveryStatus: DeliveryStatus;
  @ApiProperty({ example: false, description: 'true = llegaron todos los paquetes del envío' }) shipmentConsolidated: boolean;
  @ApiProperty({ example: 'Paquete recibido. Guárdalo en el estante LPZ-SOP-1A2B3C' }) message: string;
}

export class WarehouseDispatchResponseDto {
  @ApiProperty({ example: UUID }) shipmentId: string;
  @ApiProperty({ enum: ['WITH_CARRIER'], example: 'WITH_CARRIER' }) status: DeliveryStatus;
  @ApiProperty({ example: 'Envío despachado al transporte' }) message: string;
}

class GenerationZoneDto {
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'null = paradas sin zona' }) zoneId: string | null;
  @ApiProperty({ example: 1 }) runs: number;
  @ApiProperty({ example: 6 }) stops: number;
}

class GenerationSkippedDto {
  @ApiProperty({ type: [String], example: [], description: 'sellerId de tiendas sin zona/pin de recojo' }) storesWithoutLocation: string[];
  @ApiProperty({ type: [String], example: [], description: 'shipmentId de envíos sin pin de entrega' }) shipmentsWithoutLocation: string[];
  @ApiProperty({ type: [String], example: [], description: 'shipmentId cuyo horario de recepción ya pasó hoy: salen el próximo día hábil' })
  outsideReceptionWindow: string[];
}

export class RunGenerationResultDto {
  @ApiProperty({ example: UUID }) warehouseId: string;
  @ApiProperty({ example: '2026-10-14', description: 'Día de servicio (hora de Bolivia)' }) serviceDate: string;
  @ApiProperty({ enum: ['MAPBOX', 'LOCAL'], example: 'LOCAL', description: 'LOCAL mientras no haya MAPBOX_SECRET_TOKEN' }) provider: string;
  @ApiProperty({ example: 2 }) pickupRuns: number;
  @ApiProperty({ example: 0 }) deliveryRuns: number;
  @ApiProperty({ example: 9 }) pickupStops: number;
  @ApiProperty({ example: 0 }) deliveryStops: number;
  @ApiProperty({ type: () => [GenerationZoneDto], description: 'Rutas y paradas por zona' }) zones: GenerationZoneDto[];
  @ApiProperty({ type: () => GenerationSkippedDto }) skipped: GenerationSkippedDto;
  @ApiProperty({ example: '2 ruta(s) de recojo generadas' }) message: string;
}

// ═════════════════════════════════════════════ Rutas ═════════════════════════════════════════════

class RunWarehouseDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'LPZ' }) code: string;
  @ApiProperty({ example: 'Depósito La Paz' }) name: string;
  @ApiProperty({ example: 'Av. 6 de Agosto 2000' }) address: string;
  @ApiProperty(LAT) lat: string;
  @ApiProperty(LNG) lng: string;
  @ApiProperty(NULL_STR) phone: string | null;
}

class RunRiderDto {
  @ApiProperty({ example: UUID, description: 'DeliveryProfile.id' }) id: string;
  @ApiProperty({ enum: RiderType, example: 'STANDARD' }) riderType: RiderType;
  @ApiProperty({ example: 'MOTO' }) vehicleType: string;
  @ApiProperty({ type: String, nullable: true, example: '1234-ABC' }) licensePlate: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Carlos Mamani' }) displayName: string | null;
  @ApiProperty({ example: '70000000' }) phone: string;
}

class RunStopSellerDto {
  @ApiProperty({ example: UUID, description: 'sellerId' }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: 'Galería Central, planta baja' }) pickupReference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '70000000' }) pickupPhone: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Lun–Sáb 9:00–13:00' }) pickupHours: string | null;
}

class RunProductMiniDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiPropertyOptional({ type: [String], example: [], description: 'Solo en los pedidos de recojo' }) imageUrls?: string[];
}

class RunStopOrderDto {
  @ApiProperty({ example: UUID, description: 'OrderTicket.id (paquete a recoger en esta tienda)' }) id: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty(NULL_STR) size: string | null;
  @ApiProperty({ enum: DeliveryStatus, example: 'READY_FOR_PICKUP' }) deliveryStatus: DeliveryStatus;
  @ApiProperty({ enum: PaymentStatus, example: 'HELD_IN_ESCROW' }) paymentStatus: PaymentStatus;
  @ApiProperty({ type: () => RunProductMiniDto }) product: RunProductMiniDto;
}

class RunStopShipmentOrderDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty(NULL_STR) size: string | null;
  @ApiProperty({ enum: DeliveryStatus, example: 'AT_WAREHOUSE' }) deliveryStatus: DeliveryStatus;
  @ApiProperty({ type: String, nullable: true, example: 'LPZ-SOP-1A2B3C', description: 'Estante donde buscarlo al cargar' }) shelfCode: string | null;
  @ApiProperty({ type: () => RunProductMiniDto }) product: RunProductMiniDto;
}

class RunStopShipmentDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: DeliveryStatus, example: 'AT_WAREHOUSE', description: 'IN_TRANSIT = ya cargado en la ruta' }) status: DeliveryStatus;
  @ApiProperty({ enum: DeliveryType, example: 'STANDARD' }) deliveryType: DeliveryType;
  @ApiProperty({ type: String, nullable: true, example: 'Portón negro', description: 'null en el pool (antes de aceptar la ruta)' }) dropoffReference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '70000000', description: 'null en el pool' }) dropoffPhone: string | null;
  @ApiProperty({ type: String, nullable: true, example: '15:00', description: 'Horario de recepción del comprador (HH:mm)' }) receptionFrom: string | null;
  @ApiProperty({ type: String, nullable: true, example: '18:00' }) receptionTo: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Daniela Rojas', description: 'null en el pool' }) buyerName: string | null;
  @ApiProperty({ type: () => [RunStopShipmentOrderDto] }) orders: RunStopShipmentOrderDto[];
}

export class RunStopDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) runId: string;
  @ApiProperty({ example: 1 }) sequence: number;
  @ApiProperty({ enum: StopType, example: 'BUYER_DROPOFF', description: 'STORE_PICKUP = tienda, BUYER_DROPOFF = comprador, WAREHOUSE = vuelta al depósito' }) type: StopType;
  @ApiProperty({ enum: StopStatus, example: 'PENDING' }) status: StopStatus;
  @ApiProperty(NULL_STR) sellerId: string | null;
  @ApiProperty({ type: String, nullable: true, example: UUID }) shipmentId: string | null;
  @ApiProperty(NULL_STR) warehouseId: string | null;
  @ApiProperty(LAT) lat: string;
  @ApiProperty(LNG) lng: string;
  @ApiProperty({ type: String, nullable: true, example: UUID }) zoneId: string | null;
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true }) zone: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE, description: 'ETA planificado (se recalcula al iniciar y al cerrar paradas)' }) etaAt: string | null;
  @ApiProperty({ type: Number, nullable: true, example: 540, description: 'Manejo desde la parada anterior (s)' }) legDurationS: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 2300 }) legDistanceM: number | null;
  @ApiProperty(NULL_DATE) arrivedAt: string | null;
  @ApiProperty(NULL_DATE) completedAt: string | null;
  @ApiProperty(NULL_STR) failReason: string | null;
  @ApiProperty(NULL_DATE) nearNotifiedAt: string | null;
  @ApiProperty(NULL_DATE) arrivedNotifiedAt: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: () => RunStopSellerDto, nullable: true, description: 'Solo en STORE_PICKUP' }) seller: RunStopSellerDto | null;
  @ApiProperty({ type: () => [RunStopOrderDto], description: 'STORE_PICKUP: pedidos a recoger en esta tienda (vacío en las demás)' }) orders: RunStopOrderDto[];
  @ApiProperty({ type: () => RunStopShipmentDto, nullable: true, description: 'Solo en BUYER_DROPOFF' }) shipment: RunStopShipmentDto | null;
}

export class DeliveryRunDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: RunType, example: 'DELIVERY', description: 'PICKUP (mañana), DELIVERY (tarde) o PRIORITY (un envío prioritario)' }) type: RunType;
  @ApiProperty({ enum: RunStatus, example: 'ASSIGNED' }) status: RunStatus;
  @ApiProperty({
    example: 'Yendo a la tienda',
    description: 'Estado para mostrar: «Sin repartidor», «Asignada», «En curso», «Terminada», «Cancelada»; en PRIORITY en curso, «Yendo a la tienda» o «En camino al comprador»',
  })
  statusLabel: string;
  @ApiProperty({
    enum: ['TO_STORE', 'TO_BUYER'],
    nullable: true,
    example: 'TO_STORE',
    description: 'Solo PRIORITY en curso: la ruta prioritaria nace IN_PROGRESS al asignarse (la moto va directo a la tienda); TO_STORE hasta el recojo, después TO_BUYER',
  })
  phase: 'TO_STORE' | 'TO_BUYER' | null;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'null en PRIORITY' }) warehouseId: string | null;
  @ApiProperty({ type: String, nullable: true, example: UUID }) riderId: string | null;
  @ApiProperty({ type: String, nullable: true, example: UUID }) zoneId: string | null;
  @ApiProperty({ example: '2026-10-14T00:00:00.000Z', description: 'Día de servicio' }) serviceDate: string;
  @ApiProperty({ enum: ['MAPBOX', 'LOCAL'], example: 'LOCAL' }) provider: string;
  @ApiProperty(NULL_STR) optimizationRef: string | null;
  @ApiProperty({
    type: Object,
    nullable: true,
    example: { type: 'LineString', coordinates: [[-68.1267, -16.5103], [-68.12, -16.52]] },
    description: 'GeoJSON LineString del recorrido completo (para dibujar en el mapa). Solo en el DETALLE (`GET …/runs/:id`) y en las acciones; en los listados va `null` (ver `hasGeometry`)',
  })
  geometry: Record<string, unknown> | null;
  @ApiProperty({ example: true, description: 'La ruta tiene recorrido para el mapa (pedirlo con el detalle)' }) hasGeometry: boolean;
  @ApiProperty({ type: Number, nullable: true, example: 12500 }) distanceM: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 2700, description: 'Solo manejo (s)' }) durationS: number | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE, description: 'Salida planificada (entrega: inicio del reparto de la tarde)' }) plannedStartAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE, description: 'Fin estimado (manejo + paradas + esperas por horario)' }) estimatedEndAt: string | null;
  @ApiProperty({ type: Number, nullable: true, example: 95, description: 'Tiempo estimado del recorrido completo, en minutos' }) estimatedMinutes: number | null;
  @ApiProperty(NULL_STR) createdById: string | null;
  @ApiProperty(NULL_DATE) assignedAt: string | null;
  @ApiProperty(NULL_DATE) startedAt: string | null;
  @ApiProperty(NULL_DATE) completedAt: string | null;
  @ApiProperty(NULL_DATE) cancelledAt: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: () => RunWarehouseDto, nullable: true }) warehouse: RunWarehouseDto | null;
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true, description: 'Zona de la ruta (null = varias zonas)' }) zone: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: () => RunRiderDto, nullable: true }) rider: RunRiderDto | null;
  @ApiProperty({ example: 7, description: 'Paquetes de la ruta' }) packages: number;
  @ApiProperty({ example: 5 }) stopsCount: number;
  @ApiProperty({ type: () => [RunStopDto], description: 'Paradas en orden de visita' }) stops: RunStopDto[];
}

export class RunActionResponseDto extends DeliveryRunDto {
  @ApiProperty({ example: 'Ruta asignada. Carga los paquetes en el depósito escaneando sus etiquetas.' }) message: string;
  @ApiPropertyOptional({ example: 0, description: 'Solo en start: paradas de entrega que salieron de la ruta por no cargarse' }) skipped?: number;
}

export class RunPageDto {
  @ApiProperty({ type: () => [DeliveryRunDto] }) data: DeliveryRunDto[];
  @ApiProperty({ example: 12 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}

export class LocationIngestResponseDto {
  @ApiProperty({ example: 3, description: 'Puntos aceptados (los viejos, repetidos o imposibles se descartan)' }) accepted: number;
  @ApiPropertyOptional({ example: 'Sin ruta activa: no se comparte la ubicación', description: 'Solo cuando accepted = 0' }) reason?: string;
}

// ═════════════════════════════════════════════ Custodia QR ═════════════════════════════════════════════

class LabelPrintDto {
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ example: 'Polera oversize' }) product: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty(NULL_STR) size: string | null;
  @ApiProperty({ enum: DeliveryType, example: 'STANDARD' }) deliveryType: DeliveryType;
  @ApiProperty({ example: 'Depósito LPZ', description: '"PRIORITARIO · directo al comprador" o "Depósito LPZ[ → Ciudad destino]"' }) route: string;
  @ApiProperty({ type: String, nullable: true, example: 'SOP' }) zoneCode: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Sopocachi' }) zoneName: string | null;
  @ApiProperty({ type: String, nullable: true, example: '#E53935' }) zoneColor: string | null;
  @ApiProperty({ example: '3F1C2A9E', description: 'Id corto de la orden' }) shortId: string;
}

export class PackageLabelDto {
  @ApiProperty({ example: UUID }) orderId: string;
  @ApiProperty({ example: UUID }) shipmentId: string;
  @ApiProperty({ example: 1, description: 'Sube con ?reprint=true; la etiqueta anterior deja de valer' }) labelVersion: number;
  @ApiProperty({ example: 'JP1.k1.AbC…', description: 'Contenido cifrado del QR (no tiene datos legibles del comprador)' }) code: string;
  @ApiProperty({ example: 'data:image/png;base64,iVBORw0KGgo…', description: 'PNG del QR (data URL)' }) qrImageBase64: string;
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true, description: 'Zona de entrega (color de la etiqueta)' }) zone: DeliveryZoneViewEntity | null;
  @ApiProperty({ example: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="440">…</svg>', description: 'Etiqueta lista para imprimir (300×440): franjas con el color y código de la zona, QR negro sobre blanco' })
  labelSvg: string;
  @ApiProperty({ type: () => LabelPrintDto, description: 'Datos sueltos para armar una etiqueta propia' }) print: LabelPrintDto;
}

export class DeliveryQrDto {
  @ApiProperty({ example: UUID }) shipmentId: string;
  @ApiProperty({ example: 'JP1.k1.XyZ…', description: 'QR de un solo uso' }) code: string;
  @ApiProperty({ example: 'data:image/png;base64,iVBORw0KGgo…' }) qrImageBase64: string;
  @ApiProperty({ example: DATE, description: 'Vence a los DELIVERY_QR_TTL_SECONDS (10 min); se puede pedir otro' }) expiresAt: string;
}

export class HandoffScanResponseDto {
  @ApiProperty({
    enum: ['STORE_PICKUP', 'WAREHOUSE_RECEIVED', 'LOADED_FOR_DELIVERY', 'DELIVERED'],
    example: 'STORE_PICKUP',
    description: 'Qué hizo el escaneo. El resto de los campos depende de la acción (ver descripción del endpoint)',
  })
  action: string;
  @ApiProperty({ example: 'Pedido recogido' }) message: string;
  // STORE_PICKUP estándar / LOADED_FOR_DELIVERY
  @ApiPropertyOptional({ example: UUID, description: 'STORE_PICKUP (estándar) y LOADED_FOR_DELIVERY' }) runId?: string;
  @ApiPropertyOptional({ example: UUID, description: 'STORE_PICKUP (estándar) y LOADED_FOR_DELIVERY' }) stopId?: string;
  @ApiPropertyOptional({ example: false, description: 'STORE_PICKUP estándar: true = se recogió todo en esa tienda' }) stopDone?: boolean;
  @ApiPropertyOptional({ example: false, description: 'LOADED_FOR_DELIVERY: true = el envío quedó cargado completo (pasa a IN_TRANSIT)' }) shipmentLoaded?: boolean;
  @ApiPropertyOptional({ example: false, description: 'STORE_PICKUP prioritario: true = se recogieron todas las órdenes del envío' }) shipmentPickedUp?: boolean;
  // WAREHOUSE_RECEIVED
  @ApiPropertyOptional({ example: UUID, description: 'WAREHOUSE_RECEIVED' }) orderId?: string;
  @ApiPropertyOptional({ example: UUID, description: 'WAREHOUSE_RECEIVED' }) shipmentId?: string;
  @ApiPropertyOptional({ example: 'LPZ-SOP-1A2B3C', description: 'WAREHOUSE_RECEIVED' }) shelfCode?: string;
  @ApiPropertyOptional({ type: () => DeliveryZoneViewEntity, nullable: true, description: 'WAREHOUSE_RECEIVED' }) zone?: DeliveryZoneViewEntity | null;
  @ApiPropertyOptional({ enum: DeliveryStatus, example: 'AT_WAREHOUSE', description: 'WAREHOUSE_RECEIVED' }) deliveryStatus?: DeliveryStatus;
  @ApiPropertyOptional({ example: false, description: 'WAREHOUSE_RECEIVED' }) shipmentConsolidated?: boolean;
  // DELIVERED
  @ApiPropertyOptional({ enum: HandoffMethod, example: 'QR', description: 'DELIVERED' }) method?: HandoffMethod;
  @ApiPropertyOptional({ type: () => ShipmentEntity, description: 'DELIVERED: el envío entregado' }) shipment?: ShipmentEntity;
  @ApiPropertyOptional({ example: DATE, description: 'DELIVERED: el pago se libera a la tienda en esta fecha (+24 h)' }) confirmationDeadline?: string;
}

class CustodyWarehouseDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'LPZ' }) code: string;
  @ApiProperty({ example: 'Depósito La Paz' }) name: string;
}

export class CustodyEventDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: CustodyEventType, example: 'WAREHOUSE_RECEIVED' }) type: CustodyEventType;
  @ApiProperty({ type: String, nullable: true, example: UUID }) orderId: string | null;
  @ApiProperty({ enum: HandoffMethod, example: 'QR' }) method: HandoffMethod;
  @ApiProperty({ type: String, nullable: true, example: UUID }) runId: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: () => CustodyWarehouseDto, nullable: true }) warehouse: CustodyWarehouseDto | null;
}

// ═════════════════════════════════════════════ Rastreo y mapas ═════════════════════════════════════════════

class TrackingCarrierDto {
  @ApiProperty({ example: 'Trans Copacabana' }) name: string;
  @ApiProperty(NULL_STR) trackingCode: string | null;
}

class TrackingRiderDto {
  @ApiProperty({ type: String, nullable: true, example: 'Carlos Mamani' }) displayName: string | null;
  @ApiProperty({ example: 'MOTO' }) vehicleType: string;
  @ApiProperty({ type: String, nullable: true, example: '1234-ABC' }) licensePlate: string | null;
  @ApiProperty({ example: '70000000' }) phone: string;
}

class TrackingRunDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID, description: 'Parada de este envío (o de la tienda que pregunta)' }) stopId: string;
  @ApiProperty({ type: Number, nullable: true, example: 2, description: 'Paradas antes de la tuya (0 = eres la siguiente)' }) stopsAway: number | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE }) etaAt: string | null;
  @ApiProperty({ type: Object, nullable: true, example: null, description: 'GeoJSON del recorrido: solo para ADMIN' }) geometry: Record<string, unknown> | null;
}

class TrackingLiveDto {
  @ApiProperty({ example: -16.5103 }) lat: number;
  @ApiProperty({ example: -68.1267 }) lng: number;
  @ApiProperty({ example: 1760464800000, description: 'Epoch en ms de la posición' }) ts: number;
  @ApiProperty({ type: Number, nullable: true, example: 90 }) heading: number | null;
}

export class ShipmentTrackingDto {
  @ApiProperty({ example: UUID }) shipmentId: string;
  @ApiProperty({ enum: DeliveryStatus, example: 'IN_TRANSIT' }) status: DeliveryStatus;
  @ApiProperty({ enum: DeliveryType, example: 'STANDARD' }) deliveryType: DeliveryType;
  @ApiProperty({ example: false }) isIntercity: boolean;
  @ApiProperty(NULL_DATE) estimatedDispatchDate: string | null;
  @ApiProperty(NULL_DATE) deliveredAt: string | null;
  @ApiProperty({ type: () => TrackingCarrierDto, nullable: true, description: 'Interciudad: transporte y guía' }) carrier: TrackingCarrierDto | null;
  @ApiProperty({ type: () => TrackingRiderDto, nullable: true, description: 'Solo con el envío IN_TRANSIT' }) rider: TrackingRiderDto | null;
  @ApiProperty({ type: () => TrackingRunDto, nullable: true, description: 'Ruta activa con la parada de este envío' }) run: TrackingRunDto | null;
  @ApiProperty({
    type: () => TrackingLiveDto,
    nullable: true,
    description: 'Posición en vivo: comprador cuando su entrega es la siguiente parada y el envío está IN_TRANSIT; tienda cuando su recojo es el siguiente; admin siempre',
  })
  live: TrackingLiveDto | null;
  @ApiProperty({ type: () => [CustodyEventDto], description: 'Línea de tiempo de traspasos' }) timeline: CustodyEventDto[];
}

export class MapsConfigDto {
  @ApiProperty({ enum: ['MAPBOX', 'LOCAL'], example: 'LOCAL', description: 'Proveedor de rutas activo en el servidor' }) provider: string;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Token PÚBLICO de Mapbox para los mapas del front (null = sin configurar: mostrar el mapa con otro proveedor o sin mapa base)' })
  mapboxPublicToken: string | null;
  @ApiProperty({ example: 'mapbox://styles/mapbox/streets-v12' }) styleUrl: string;
  @ApiProperty({ enum: ['MAPBOX', 'OSM'], example: 'OSM', description: 'De dónde salen las teselas de `tileUrlTemplate` (OSM mientras no haya MAPBOX_PUBLIC_TOKEN)' }) tileProvider: string;
  @ApiProperty({ example: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', description: 'Plantilla para `TileLayer(urlTemplate:)` de flutter_map' }) tileUrlTemplate: string;
  @ApiProperty({ example: '© OpenStreetMap contributors', description: 'Texto de atribución que hay que mostrar sobre el mapa' }) attribution: string;
  @ApiProperty({ example: false }) optimizationV2: boolean;
}

class AdminMapRiderDto {
  @ApiProperty({ example: UUID }) riderId: string;
  @ApiProperty({ type: String, nullable: true, example: UUID }) runId: string | null;
  @ApiProperty({ example: -16.5103 }) lat: number;
  @ApiProperty({ example: -68.1267 }) lng: number;
  @ApiProperty({ example: 12 }) accuracy: number;
  @ApiProperty({ example: 90 }) heading: number;
  @ApiProperty({ example: 6.5, description: 'm/s' }) speed: number;
  @ApiProperty({ example: 1760464800000 }) ts: number;
  @ApiProperty({ type: String, nullable: true, example: 'Carlos Mamani' }) displayName: string | null;
}

class AdminMapStopDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 1 }) sequence: number;
  @ApiProperty({ enum: StopType, example: 'STORE_PICKUP' }) type: StopType;
  @ApiProperty({ enum: StopStatus, example: 'PENDING' }) status: StopStatus;
  @ApiProperty(LAT) lat: string;
  @ApiProperty(LNG) lng: string;
  @ApiProperty(NULL_DATE) etaAt: string | null;
  @ApiProperty(NULL_STR) shipmentId: string | null;
  @ApiProperty(NULL_STR) sellerId: string | null;
}

class AdminMapRunDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: RunType, example: 'PICKUP' }) type: RunType;
  @ApiProperty({ enum: RunStatus, example: 'IN_PROGRESS' }) status: RunStatus;
  @ApiProperty(NULL_STR) riderId: string | null;
  @ApiProperty(NULL_STR) warehouseId: string | null;
  @ApiProperty(NULL_INT) distanceM: number | null;
  @ApiProperty(NULL_INT) durationS: number | null;
  @ApiProperty({ type: () => [AdminMapStopDto] }) stops: AdminMapStopDto[];
}

export class AdminDeliveryMapDto {
  @ApiProperty({ type: () => [WarehouseEntity] }) warehouses: WarehouseEntity[];
  @ApiProperty({ type: () => [AdminMapRiderDto], description: 'Repartidores con posición de los últimos 2 min' }) riders: AdminMapRiderDto[];
  @ApiProperty({ type: () => [AdminMapRunDto], description: 'Rutas abiertas (PLANNED, ASSIGNED, IN_PROGRESS), máx. 200' }) runs: AdminMapRunDto[];
}

// ═════════════════════════════════════════════ Premios de destacado ═════════════════════════════════════════════

export class FeaturedCreditEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ example: 7, description: 'Días de destacado del premio' }) days: number;
  @ApiProperty({ enum: FeaturedCreditStatus, example: 'AVAILABLE' }) status: FeaturedCreditStatus;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'Plan con el que se ganó' }) planId: string | null;
  @ApiProperty({ example: 100, description: 'Ventas que lo generaron' }) salesTarget: number;
  @ApiProperty({ example: 'SALES_REWARD' }) reason: string;
  @ApiProperty(NULL_DATE) usedAt: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

class CreditPlacementDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: PlacementStatus, example: 'ACTIVE' }) status: PlacementStatus;
  @ApiProperty({ example: DATE }) startsAt: string;
  @ApiProperty({ example: DATE }) endsAt: string;
  @ApiProperty({ example: { id: UUID, title: 'Polera oversize' } }) product: { id: string; title: string } | null;
}

class MyFeaturedCreditDto extends FeaturedCreditEntity {
  @ApiProperty({ type: () => CreditPlacementDto, nullable: true, description: 'Destacado en el que se canjeó' }) placement: CreditPlacementDto | null;
}

class CreditsProgressDto {
  @ApiProperty({ example: 37, description: 'Ventas contadas hacia el próximo premio' }) salesCounted: number;
  @ApiProperty({ example: 100 }) salesTarget: number;
  @ApiProperty({ example: 63 }) remaining: number;
  @ApiProperty({ example: 7 }) rewardDays: number;
}

export class FeaturedCreditsMineDto {
  @ApiProperty({ example: true, description: 'El plan vigente tiene el beneficio "1 destacado cada N ventas"' }) benefitActive: boolean;
  @ApiProperty({ example: { code: 'OFICIAL', name: 'Tienda Oficial' } }) plan: { code: string; name: string };
  @ApiProperty({ type: () => CreditsProgressDto, nullable: true, description: 'null si el plan no tiene el beneficio' }) progress: CreditsProgressDto | null;
  @ApiProperty({ example: 1, description: 'Premios sin usar' }) available: number;
  @ApiProperty({ type: () => [MyFeaturedCreditDto] }) credits: MyFeaturedCreditDto[];
}

export class RedeemCreditResponseDto {
  @ApiProperty({ type: () => FeaturedPlacementEntity, description: 'Destacado creado (isReward: true, monto 0, sin paymentIntent)' }) placement: FeaturedPlacementEntity;
  @ApiProperty({ example: 'Destacado activado por 7 día(s)' }) message: string;
}

class AdminCreditPlacementDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: PlacementStatus, example: 'ACTIVE' }) status: PlacementStatus;
  @ApiProperty({ type: String, nullable: true, example: UUID }) productId: string | null;
}

export class AdminFeaturedCreditDto extends FeaturedCreditEntity {
  @ApiProperty({ example: { id: UUID, storeName: 'Tienda Don Pepe' } }) seller: { id: string; storeName: string };
  @ApiProperty({ type: () => AdminCreditPlacementDto, nullable: true }) placement: AdminCreditPlacementDto | null;
}

// ═════════════════════════════════════════════ Planes y suscripciones ═════════════════════════════════════════════

export class PlanWithBenefitsDto extends SubscriptionPlanEntity {
  @ApiProperty({ type: () => [PlanBenefitDto], description: 'Beneficios listos para mostrar en la comparación de planes' }) benefits: PlanBenefitDto[];
}

class PlanRefDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'PARTICULAR' }) code: string;
  @ApiProperty({ example: 'Particular' }) name: string;
}

class PlanSellersCountDto {
  @ApiProperty({ example: 25, description: 'Tiendas en este plan' }) sellers: number;
}

export class AdminPlanDto extends PlanWithBenefitsDto {
  @ApiProperty({ type: () => PlanRefDto, nullable: true, description: 'Plan de respaldo al vencer' }) fallbackPlan: PlanRefDto | null;
  @ApiProperty({ type: () => PlanSellersCountDto }) _count: PlanSellersCountDto;
}

export class AdminPlanDetailDto extends SubscriptionPlanEntity {
  @ApiProperty({ type: () => PlanRefDto, nullable: true }) fallbackPlan: PlanRefDto | null;
}

class SubPlanMiniDto extends PlanRefDto {
  @ApiProperty({ type: Number, nullable: true, example: 50 }) salesLimitPerPeriod: number | null;
  @ApiProperty({ type: Number, nullable: true, example: null }) activeProductsLimit: number | null;
}

class SubOptionMiniDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: BillingPeriod, example: 'ANNUAL' }) billingPeriod: BillingPeriod;
  @ApiProperty({ type: String, example: '490' }) price: string;
  @ApiProperty({ type: String, example: '3' }) commissionPercentage: string;
  @ApiPropertyOptional({ example: true }) isActive?: boolean;
}

class ScheduledOptionDto extends SubOptionMiniDto {
  @ApiProperty({ type: () => PlanRefDto }) plan: PlanRefDto;
}

export class SubscriptionPaymentDto {
  @ApiProperty({ example: UUID }) paymentIntentId: string;
  @ApiProperty({ type: String, example: '490' }) amount: string;
  @ApiProperty({ enum: IntentStatus, example: 'AWAITING_PAYMENT' }) status: IntentStatus;
  @ApiProperty({ type: () => QrDataDto }) qrData: QrDataDto;
}

export class SellerSubscriptionDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ example: UUID }) planId: string;
  @ApiProperty({ example: UUID }) planOptionId: string;
  @ApiProperty({ enum: SellerSubscriptionStatus, example: 'ACTIVE' }) status: SellerSubscriptionStatus;
  @ApiProperty({ enum: BillingPeriod, example: 'ANNUAL' }) billingPeriod: BillingPeriod;
  @ApiProperty({ type: String, example: '490', description: 'Precio congelado al contratar' }) priceSnapshot: string;
  @ApiProperty({ type: String, example: '3', description: 'Comisión % congelada mientras dure la suscripción' }) commissionSnapshot: string;
  @ApiProperty(NULL_DATE) currentPeriodStart: string | null;
  @ApiProperty(NULL_DATE) currentPeriodEnd: string | null;
  @ApiProperty({ ...NULL_DATE, description: 'Fin de la gracia (status GRACE)' }) graceEndsAt: string | null;
  @ApiProperty({ example: true }) autoRenew: boolean;
  @ApiProperty({ example: false }) cancelAtPeriodEnd: boolean;
  @ApiProperty({ ...NULL_STR, description: 'Bajada de plan programada para el fin del período' }) scheduledPlanOptionId: string | null;
  @ApiProperty({ ...NULL_STR, description: 'Admin que la asignó (acuerdo especial)' }) assignedById: string | null;
  @ApiProperty(NULL_STR) note: string | null;
  @ApiProperty(NULL_DATE) renewalNotice7dAt: string | null;
  @ApiProperty(NULL_DATE) renewalNotice1dAt: string | null;
  @ApiProperty(NULL_DATE) cancelledAt: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: () => SubPlanMiniDto }) plan: SubPlanMiniDto;
  @ApiProperty({ type: () => SubOptionMiniDto }) planOption: SubOptionMiniDto;
  @ApiProperty({ type: () => ScheduledOptionDto, nullable: true }) scheduledPlanOption: ScheduledOptionDto | null;
}

class CurrentSubscriptionDto extends SellerSubscriptionDto {
  @ApiProperty({ type: () => SubscriptionPaymentDto, nullable: true, description: 'QR de renovación vigente (si se pidió)' }) renewalPayment: SubscriptionPaymentDto | null;
}

class PendingSubscriptionDto extends SellerSubscriptionDto {
  @ApiProperty({ type: () => SubscriptionPaymentDto, nullable: true, description: 'QR vigente para pagarla (null si venció: volver a elegir la opción)' }) payment: SubscriptionPaymentDto | null;
}

export class MySubscriptionDto {
  @ApiProperty({ type: () => SellerTermsDto, description: 'Plan y comisión que rigen hoy' }) terms: SellerTermsDto;
  @ApiProperty({ type: () => [PlanBenefitDto], description: 'Beneficios del plan vigente' }) benefits: PlanBenefitDto[];
  @ApiProperty({ type: () => CurrentSubscriptionDto, nullable: true, description: 'Suscripción ACTIVE o GRACE' }) current: CurrentSubscriptionDto | null;
  @ApiProperty({ type: () => PendingSubscriptionDto, nullable: true, description: 'Suscripción PENDING_PAYMENT' }) pending: PendingSubscriptionDto | null;
}

export class SubscribeResponseDto {
  @ApiProperty({ example: 'Pendiente de pago. Escanea el QR.' }) message: string;
  @ApiPropertyOptional({ example: false, description: 'true = bajada de plan programada para el fin del período (sin QR)' }) scheduled?: boolean;
  @ApiPropertyOptional({ example: UUID }) subscriptionId?: string;
  @ApiProperty({ type: () => SubscriptionPaymentDto, nullable: true, description: 'QR a pagar (null en opción NONE o cambio programado)' }) payment: SubscriptionPaymentDto | null;
  @ApiPropertyOptional({ type: () => SellerSubscriptionDto, description: 'Solo en la asignación sin cobro del admin' }) subscription?: SellerSubscriptionDto;
}

export class RenewSubscriptionResponseDto {
  @ApiProperty({ example: 'Renovación pendiente de pago. Escanea el QR.' }) message: string;
  @ApiProperty({ example: UUID }) subscriptionId: string;
  @ApiProperty({ type: () => SubscriptionPaymentDto }) payment: SubscriptionPaymentDto;
}

class AdminSubscriptionItemDto extends SellerSubscriptionDto {
  @ApiProperty({ example: { id: UUID, storeName: 'Tienda Don Pepe' } }) seller: { id: string; storeName: string };
}

export class AdminSubscriptionPageDto {
  @ApiProperty({ type: () => [AdminSubscriptionItemDto] }) items: AdminSubscriptionItemDto[];
  @ApiProperty({ example: 40 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}

class PlanRevenueRowDto {
  @ApiProperty({ type: () => PlanRefDto, nullable: true }) plan: PlanRefDto | null;
  @ApiProperty({ example: 12 }) payments: number;
  @ApiProperty({ type: String, example: '5880.00' }) amount: string;
}

export class PlanRevenueDto {
  @ApiProperty({ example: '2026-10-01' }) from: string;
  @ApiProperty({ example: '2026-10-31' }) to: string;
  @ApiProperty({ type: String, example: '5880.00' }) total: string;
  @ApiProperty({ type: () => [PlanRevenueRowDto] }) byPlan: PlanRevenueRowDto[];
}

// ═════════════════════════════════════════════ Identidad y repartidores ═════════════════════════════════════════════

export class IdentityVerificationDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ enum: IdentityPurpose, example: 'SELLER' }) purpose: IdentityPurpose;
  @ApiProperty({ example: 'MANUAL', description: 'MANUAL (revisión del admin) o el proveedor configurado' }) provider: string;
  @ApiProperty(NULL_STR) providerRef: string | null;
  @ApiProperty({ enum: IdentityStatus, example: 'PENDING', description: 'PENDING (faltan fotos) → PROCESSING → MANUAL_REVIEW → APPROVED / REJECTED' }) status: IdentityStatus;
  @ApiProperty(NULL_STR) ciFrontUrl: string | null;
  @ApiProperty(NULL_STR) ciBackUrl: string | null;
  @ApiProperty(NULL_STR) selfieUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Muestra 3 dedos y escribe el código 4821 en un papel', description: 'Gesto + código que deben verse en la selfie' })
  livenessChallenge: string | null;
  @ApiProperty({ type: Boolean, nullable: true, example: null, description: 'El OCR del carnet coincide con el CI declarado' }) ocrMatched: boolean | null;
  @ApiProperty({ type: Number, nullable: true, example: null }) faceMatchScore: number | null;
  @ApiProperty({ type: Number, nullable: true, example: null }) livenessScore: number | null;
  @ApiProperty({ example: 0 }) attempts: number;
  @ApiProperty(NULL_STR) rejectionReason: string | null;
  @ApiProperty(NULL_STR) reviewedById: string | null;
  @ApiProperty(NULL_DATE) reviewedAt: string | null;
  @ApiProperty({ example: DATE }) consentAt: string;
  @ApiProperty({ example: '2026-10' }) consentVersion: string;
  @ApiProperty({ ...NULL_DATE, description: 'Las fotos se borran IDENTITY_MEDIA_RETENTION_DAYS días después de la decisión' }) mediaPurgedAt: string | null;
  @ApiProperty({ example: false, description: 'Vendedor aprobado antes del módulo: no se le pide nada' }) isLegacy: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ example: false }) hasCiFront: boolean;
  @ApiProperty({ example: false }) hasCiBack: boolean;
  @ApiProperty({ example: false }) hasSelfie: boolean;
}

export class IdentityActionResponseDto extends IdentityVerificationDto {
  @ApiProperty({ example: 'Sube el anverso y reverso de tu carnet y la selfie' }) message: string;
}

export class DiditSessionResponseDto extends IdentityVerificationDto {
  @ApiProperty({ example: 'Continúa la verificación en Didit' }) message: string;
  @ApiProperty({ type: String, nullable: true }) sessionUrl: string | null;
}

class IdentityUserDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'daniela@gmail.com' }) email: string;
  @ApiProperty({ type: String, nullable: true, example: 'Daniela Rojas' }) displayName: string | null;
  @ApiProperty({ example: '70000000' }) phone: string;
}

class IdentityReviewItemDto extends IdentityVerificationDto {
  @ApiProperty({ type: () => IdentityUserDto }) user: IdentityUserDto;
}

export class IdentityReviewPageDto {
  @ApiProperty({ type: () => [IdentityReviewItemDto] }) data: IdentityReviewItemDto[];
  @ApiProperty({ example: 3 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}

class SameCiDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ enum: IdentityStatus, example: 'REJECTED' }) status: IdentityStatus;
  @ApiProperty({ enum: IdentityPurpose, example: 'RIDER' }) purpose: IdentityPurpose;
}

export class IdentityAdminDetailDto extends IdentityVerificationDto {
  @ApiProperty({ type: String, nullable: true, example: '1234567', description: 'CI declarado (descifrado, solo admin)' }) ciNumber: string | null;
  @ApiProperty({ type: Object, nullable: true, example: { text: '…', ciNumber: '1234567' }, description: 'Resultado del OCR del anverso' }) ocrData: Record<string, unknown> | null;
  @ApiProperty({ type: () => IdentityUserDto }) user: IdentityUserDto;
  @ApiProperty({ type: () => [SameCiDto], description: 'El mismo CI en otras cuentas' }) sameCiInOtherAccounts: SameCiDto[];
}

export class RiderApplicationEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ enum: RiderApplicationStatus, example: 'DRAFT' }) status: RiderApplicationStatus;
  @ApiProperty({ enum: RiderType, example: 'STANDARD' }) riderType: RiderType;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) department: BolivianDepartment;
  @ApiProperty({ example: 'El Alto' }) city: string;
  @ApiProperty({ example: 'MOTO' }) vehicleType: string;
  @ApiProperty({ type: String, nullable: true, example: '1234-ABC' }) licensePlate: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'María Quispe' }) emergencyContactName: string | null;
  @ApiProperty({ type: String, nullable: true, example: '71111111' }) emergencyContactPhone: string | null;
  @ApiProperty(NULL_STR) identityVerificationId: string | null;
  @ApiProperty(NULL_STR) rejectionReason: string | null;
  @ApiProperty(NULL_STR) reviewedById: string | null;
  @ApiProperty(NULL_DATE) reviewedAt: string | null;
  @ApiProperty(NULL_DATE) submittedAt: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

export class MyRiderApplicationDto {
  @ApiProperty({ type: () => RiderApplicationEntity, nullable: true, description: 'null si todavía no la empezó' }) application: RiderApplicationEntity | null;
  @ApiProperty({ type: () => [IdentityVerificationDto], description: 'Última verificación de cada propósito (si ya verificó como vendedor no repite)' }) identity: IdentityVerificationDto[];
}

class RiderApplicationAdminItemDto extends RiderApplicationEntity {
  @ApiProperty({ type: () => IdentityUserDto }) user: IdentityUserDto;
  @ApiProperty({ type: String, nullable: true, enum: ['APPROVED'], example: 'APPROVED', description: 'APPROVED si ya tiene la identidad aprobada; null si no' }) identityStatus: string | null;
}

export class RiderApplicationPageDto {
  @ApiProperty({ type: () => [RiderApplicationAdminItemDto] }) data: RiderApplicationAdminItemDto[];
  @ApiProperty({ example: 2 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}
