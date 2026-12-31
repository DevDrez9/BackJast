import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AccountStatus,
  BolivianDepartment,
  DeliveryStatus,
  DeliveryType,
  FulfillmentMode,
  FeaturedTarget,
  IntentStatus,
  PaymentPurpose,
  PaymentStatus,
  PlacementStatus,
  ProductStatus,
  SupportTicketStatus,
} from '@prisma/client';
import {
  DeliveryProfileEntity,
  OfferEntity,
  OrderTicketEntity,
  PaymentIntentEntity,
  ReviewEntity,
  ShipmentEntity,
  SupportTicketEntity,
  DeliveryZoneViewEntity,
} from './entities';
import { ProductCardDto, ProductCardWithStatusDto, QrDataDto, StoreMiniDto } from './responses';

/**
 * Respuestas que el front necesitaba declaradas (documento "Lo que falta en el
 * backend v2 para integrar el front", 2026-10-05). Igual que el resto de los
 * esquemas: solo documentación, reflejan lo que devuelve cada servicio.
 * Decimal → string, DateTime → string ISO-8601.
 */

const UUID = '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70';
const DATE = '2026-09-30T14:00:00.000Z';

// ───────────────────────────── Checkout: cotización y detalle por QR ─────────────────────────────

export class ReceptionWindowDto {
  @ApiProperty({ example: '15:00', description: 'HH:mm, hora de Bolivia' }) from: string;
  @ApiProperty({ example: '18:00' }) to: string;
}

export class QuoteShipmentDto {
  @ApiProperty({ enum: DeliveryType, example: 'STANDARD', description: 'Tipo de delivery con el que se cotizó este envío' }) deliveryType: DeliveryType;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) originDepartment: BolivianDepartment;
  @ApiProperty({ example: 'La Paz' }) originCity: string;
  @ApiProperty({ example: 'LA_PAZ:la paz el alto' }) originZone: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'SANTA_CRUZ' }) destDepartment: BolivianDepartment;
  @ApiProperty({ example: 'Santa Cruz de la Sierra' }) destCity: string;
  @ApiProperty({ example: true }) isIntercity: boolean;
  @ApiProperty({ type: String, example: '15', description: 'Delivery (recojo + entrega local): tarifa normal o prioritaria' }) deliveryFee: string;
  @ApiProperty({ type: String, example: '35', description: 'Interciudad: envío + delivery extra en destino (0 si es local)' }) intercityFee: string;
  @ApiProperty({ type: String, example: '50', description: 'deliveryFee + intercityFee' }) totalFee: string;
  @ApiProperty({ example: 2, description: 'Días estimados del transporte interciudad (0 = local)' }) estimatedDays: number;
  @ApiProperty({ type: String, nullable: true, example: '2026-10-15', description: 'Estándar: día del recojo (mañana, corte 13:00). null en prioritario (sale apenas la tienda lo deja listo)' }) estimatedDispatchDate: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2026-10-15', description: 'Estándar: día de entrega (mismo día en local; tras el viaje en interciudad)' }) estimatedDeliveryDate: string | null;
  @ApiProperty({ type: () => ReceptionWindowDto, nullable: true, description: 'Franja de entrega: reparto de la tarde ∩ horario del comprador' }) deliveryWindow: ReceptionWindowDto | null;
  @ApiProperty({ type: Number, nullable: true, example: 18, description: 'Minutos estimados del último tramo (depósito o tienda → comprador)' }) estimatedTravelMinutes: number | null;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'Depósito de origen (estándar)' }) warehouseId: string | null;
  @ApiProperty({ type: [String], example: [UUID], description: 'Tiendas (sellerId) que salen en este envío' }) sellerIds: string[];
  @ApiProperty({ type: [String], example: [UUID] }) productIds: string[];
}

export class QuoteItemDto {
  @ApiProperty({ example: UUID }) productId: string;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiProperty({ type: String, nullable: true, example: 'http://localhost:3003/uploads/products/a.webp' }) imageUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'M' }) size: string | null;
  @ApiProperty({ example: 2 }) quantity: number;
  @ApiProperty({ type: String, example: '100', description: 'Precio unitario con la oferta vigente' }) unitPrice: string;
  @ApiProperty({ type: String, example: '200' }) lineTotal: string;
  @ApiProperty({ type: String, example: '1', description: 'Tarifa de servicio de esta línea (1 en la primera línea de cada producto, 0 en las demás)' }) serviceFee: string;
  @ApiProperty({ type: String, nullable: true, example: null }) offerId: string | null;
}

export class QuoteErrorDto {
  @ApiProperty({ example: UUID }) productId: string;
  @ApiProperty({ type: String, nullable: true, example: null }) size: string | null;
  @ApiProperty({ example: 'La tienda Tienda Don Pepe aún no configuró su ubicación de recojo (zona y pin en el mapa)' }) message: string;
}

export class DeliveryOptionDto {
  @ApiProperty({ enum: DeliveryType, example: 'PRIORITY' }) type: DeliveryType;
  @ApiProperty({ example: true }) available: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'Por qué no está disponible: "El delivery prioritario solo está disponible para envíos dentro de la misma ciudad" o "…no está disponible en esta ciudad"',
  })
  reason: string | null;
  @ApiProperty({ type: String, nullable: true, example: '25', description: 'Suma de envíos con esta opción (null si no está disponible)' }) deliveryAmount: string | null;
  @ApiProperty({ type: String, nullable: true, example: '225', description: 'Total del QR con esta opción (null si no está disponible)' }) totalAmount: string | null;
}

class StoreServiceFeeDto {
  @ApiProperty() sellerId: string;
  @ApiProperty() storeName: string;
  @ApiProperty({ example: '5000' }) itemsAmount: string;
  @ApiProperty({ example: '2' }) serviceFeeAmount: string;
}

export class CheckoutQuoteResponseDto {
  @ApiProperty({ enum: FulfillmentMode }) fulfillmentMode: FulfillmentMode;
  @ApiProperty({ example: 'BOB' }) currency: string;
  @ApiProperty({ enum: DeliveryType, nullable: true, example: 'STANDARD', description: 'Tipo de delivery con el que salen los montos (STANDARD si el PRIORITY pedido no está disponible)' }) deliveryType: DeliveryType | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Si se pidió PRIORITY y no aplica, el motivo (y canCheckout=false)' }) deliveryError: string | null;
  @ApiProperty({ type: () => [DeliveryOptionDto], description: 'Siempre [STANDARD, PRIORITY] con su total, para el selector del front' }) deliveryOptions: DeliveryOptionDto[];
  @ApiProperty({ type: String, example: '200', description: 'Suma de los productos cotizables' }) itemsAmount: string;
  @ApiProperty({ type: String, example: '50', description: 'Suma de los envíos' }) deliveryAmount: string;
  @ApiProperty({ type: String, example: '2', description: 'Suma de las tarifas calculadas sobre el subtotal de cada tienda' }) serviceFeeAmount: string;
  @ApiProperty({ type: [StoreServiceFeeDto] }) stores: StoreServiceFeeDto[];
  @ApiProperty({ type: String, example: '252', description: 'Lo que costaría el QR si se paga ahora (productos + envío + tarifa)' }) totalAmount: string;
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true, description: 'Zona de la dirección de entrega' }) dropoffZone: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: () => ReceptionWindowDto, nullable: true, description: 'Horario de recepción usado (el del checkout o el de la dirección; null = cualquier hora del reparto)' }) reception: ReceptionWindowDto | null;
  @ApiProperty({ type: () => [QuoteShipmentDto], description: 'Un envío por zona de reparto de origen' }) shipments: QuoteShipmentDto[];
  @ApiProperty({ type: () => [QuoteItemDto], description: 'Productos que sí se pueden comprar' }) items: QuoteItemDto[];
  @ApiProperty({ type: () => [QuoteErrorDto], description: 'Productos que hoy no se pueden comprar y por qué' }) errors: QuoteErrorDto[];
  @ApiProperty({ example: true, description: 'true si no hay errores y hay al menos un producto: el checkout debería pasar' }) canCheckout: boolean;
}

class IntentOrderProductDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiProperty({ type: [String], example: [] }) imageUrls: string[];
  @ApiProperty({ type: String, example: '100' }) price: string;
  @ApiProperty({ type: () => StoreMiniDto }) seller: StoreMiniDto;
}
class IntentOrderDto extends OrderTicketEntity {
  @ApiProperty({ type: () => IntentOrderProductDto }) product: IntentOrderProductDto;
}
class IntentFeaturedDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: FeaturedTarget, example: 'STORE' }) target: FeaturedTarget;
  @ApiProperty({ enum: PlacementStatus, example: 'SCHEDULED' }) status: PlacementStatus;
  @ApiProperty({ example: 7 }) days: number;
  @ApiProperty({ example: DATE }) startsAt: string;
  @ApiProperty({ example: DATE }) endsAt: string;
}

export class PaymentIntentDetailDto {
  @ApiProperty({ type: () => PaymentIntentEntity, description: 'qrCodeUrl solo mientras se puede pagar' }) paymentIntent: PaymentIntentEntity;
  @ApiProperty({ type: () => QrDataDto, nullable: true, description: 'Mismo formato que en el checkout; null si el QR ya no se puede pagar' }) qrData: QrDataDto | null;
  @ApiProperty({ type: () => [ShipmentEntity], description: 'Envíos del checkout con sus repartidores' }) shipments: ShipmentEntity[];
  @ApiProperty({ type: () => [IntentOrderDto], description: 'Órdenes del checkout (una por producto y talla) con su tienda' }) orders: IntentOrderDto[];
  @ApiProperty({ type: () => IntentFeaturedDto, nullable: true, description: 'Solo en pagos de destacados' }) featuredPlacement: IntentFeaturedDto | null;
}

// ───────────────────────────── Órdenes ─────────────────────────────

export class MarkReadyResponseDto {
  @ApiProperty({ example: 'Orden lista. Se recogerá en el próximo turno de recojo de tu zona.' }) message: string;
  @ApiProperty({ type: () => OrderTicketEntity, description: 'La orden actualizada (READY_FOR_PICKUP, readyAt, readyById)' }) order: OrderTicketEntity;
  @ApiProperty({ example: true, description: 'true si con esta orden el envío completo quedó listo y entró al pool de repartidores' }) shipmentReadyForPickup: boolean;
}

export class DeliveryCodeDto {
  @ApiProperty({ example: UUID }) shipmentId: string;
  @ApiProperty({ example: '482913', description: 'PIN de 6 dígitos para dictar al repartidor' }) code: string;
  @ApiProperty({ enum: DeliveryStatus, example: 'IN_TRANSIT' }) status: DeliveryStatus;
}

// ───────────────────────────── QR vencidos ─────────────────────────────

class ExpiredOrderDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty({ type: () => IntentOrderProductDto }) product: Pick<IntentOrderProductDto, 'id' | 'title' | 'imageUrls'>;
}
class ExpiredIntentDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: PaymentPurpose, example: 'CHECKOUT' }) purpose: PaymentPurpose;
  @ApiProperty({ enum: IntentStatus, example: 'EXPIRED' }) status: IntentStatus;
  @ApiProperty({ type: String, example: '225' }) totalAmount: string;
  @ApiProperty({ example: DATE }) qrExpiresAt: string;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: () => [ExpiredOrderDto] }) orders: ExpiredOrderDto[];
}
export class LastExpiredIntentDto {
  @ApiProperty({ type: () => ExpiredIntentDto, nullable: true }) intent: ExpiredIntentDto | null;
  @ApiProperty({ example: true }) canReport: boolean;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Por qué no se puede reportar (null si se puede)' }) reason: string | null;
}

export class ReportPaymentResponseDto {
  @ApiProperty({ example: UUID }) ticketId: string;
  @ApiProperty({ example: UUID }) paymentIntentId: string;
  @ApiProperty({ enum: SupportTicketStatus, example: 'OPEN' }) status: SupportTicketStatus;
}

class AdminIntentOrderDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty({ type: String, example: '200' }) totalAmount: string;
  @ApiProperty({ enum: PaymentStatus, example: 'REFUNDED' }) paymentStatus: PaymentStatus;
  @ApiProperty({ description: 'Producto con su stock ACTUAL', example: { id: UUID, title: 'Polera', stockAvailable: 3, status: 'ACTIVE' } })
  product: { id: string; title: string; stockAvailable: number; status: ProductStatus };
}
class AdminIntentLogDto {
  @ApiProperty({ example: 'PAYMENT_RECEIVED' }) eventType: string;
  @ApiProperty({ type: String, example: '225' }) amount: string;
  @ApiProperty({ type: String, nullable: true, example: 'BNB-889211' }) providerRef: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
}
class AdminIntentBuyerDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ example: { email: 'user@market.com', phone: '+59177777777' } }) user: { email: string; phone: string };
}
class AdminIntentSellerDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
}
export class AdminPaymentIntentDetailDto extends PaymentIntentEntity {
  @ApiProperty({ type: String, nullable: true, example: 'BNB-889211' }) providerRef: string | null;
  @ApiProperty({ type: () => AdminIntentBuyerDto, nullable: true }) buyer: AdminIntentBuyerDto | null;
  @ApiProperty({ type: () => AdminIntentSellerDto, nullable: true }) seller: AdminIntentSellerDto | null;
  @ApiProperty({ type: () => [AdminIntentOrderDto] }) orders: AdminIntentOrderDto[];
  @ApiProperty({ type: () => IntentFeaturedDto, nullable: true }) featuredPlacement: IntentFeaturedDto | null;
  @ApiProperty({ type: () => [AdminIntentLogDto] }) paymentLogs: AdminIntentLogDto[];
  @ApiProperty({ type: () => [SupportTicketEntity], description: 'Reportes de pago (tickets PAYMENT) del usuario sobre este QR' }) reports: SupportTicketEntity[];
  @ApiProperty({ example: true, description: 'Si un pago verificado ahora recuperaría la compra' }) canRecover: boolean;
  @ApiProperty({ example: 48 }) recoveryHours: number;
}

export class VerifyPaymentResponseDto {
  @ApiProperty({ example: UUID }) paymentIntentId: string;
  @ApiProperty({ enum: ['CONFIRMED', 'RECOVERED', 'REFUNDED', 'REFUND_FAILED', 'ALREADY_PROCESSED'], example: 'RECOVERED' }) result: string;
  @ApiProperty({ example: 'Pago verificado: la compra vencida se recuperó' }) message: string;
  @ApiProperty({ type: () => PaymentIntentEntity, description: 'Estado del QR después de verificar' }) intent: PaymentIntentEntity;
}

export class RejectReportResponseDto {
  @ApiProperty({ example: 'Reporte rechazado' }) message: string;
  @ApiProperty({ example: UUID }) paymentIntentId: string;
  @ApiProperty({ example: 1 }) closedTickets: number;
}

// ───────────────────────────── Reseñas / soporte ─────────────────────────────

class ReviewProductDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiProperty({ type: [String], example: [] }) imageUrls: string[];
}
export class MyReviewDto extends ReviewEntity {
  @ApiProperty({ type: () => ReviewProductDto, description: 'Producto reseñado' }) product: ReviewProductDto;
  @ApiProperty({ type: String, nullable: true, example: 'M', description: 'Talla comprada' }) size: string | null;
  @ApiProperty({ type: () => StoreMiniDto }) seller: StoreMiniDto;
}

class SupportTicketListItemDto extends SupportTicketEntity {
  @ApiProperty({ example: '#17E40CA6', description: 'Código corto del ticket para mostrar' }) code: string;
  @ApiProperty({ type: String, nullable: true, example: '#JST-06B14F02', description: 'Solo tickets de pedido (ORDER)' }) orderCode: string | null;
  @ApiProperty({ enum: ['USER', 'RIDER', 'SUPPORT', 'SYSTEM'], example: 'RIDER', description: 'Quién abrió el caso. creatorId sigue siendo el comprador (dueño del caso): una entrega fallida la reporta el repartidor y una auto-disputa el sistema' })
  origin: 'USER' | 'RIDER' | 'SUPPORT' | 'SYSTEM';
  @ApiProperty({ example: 'el repartidor', description: 'Texto para frases («abierto por el repartidor»)' }) originLabel: string;
  @ApiProperty({
    example: { type: 'SYSTEM', displayName: 'Sistema', userId: null },
    description: 'Usar para «Reportado por …»: Sistema / Repartidor / Soporte, o el nombre del usuario si lo abrió él (type USER)',
  })
  reportedBy: { type: 'USER' | 'RIDER' | 'SUPPORT' | 'SYSTEM'; displayName: string | null; userId: string | null };
}
export class SupportTicketPageDto {
  @ApiProperty({ type: () => [SupportTicketListItemDto] }) data: SupportTicketListItemDto[];
  @ApiProperty({ example: 3 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 50 }) limit: number;
}
class TicketRelatedDto {
  @ApiProperty({ type: String, nullable: true, example: UUID }) sellerId: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Tienda Don Pepe' }) storeName: string | null;
  @ApiProperty({ type: String, nullable: true, example: '200', description: 'Orden: total de la orden; pago: total del QR; reseña: total de la orden reseñada' }) amount: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'comprador@mail.com', description: 'En GENERAL: correo de quien escribió. En USER: correo de la cuenta reportada' }) buyerEmail: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Polera oversize', description: 'Título del producto o live asociado' }) title: string | null;
  @ApiPropertyOptional({ type: String, example: 'Disputa del pedido #JST-06B14F02: Kettlebell 8kg rojo', description: 'Solo ORDER: título listo para mostrar' }) displayTitle?: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Daniela Rojas', description: 'Nombre de quien escribió (GENERAL) o de la cuenta reportada (USER)' }) userName?: string | null;
  @ApiPropertyOptional({ type: String, example: '+59170000000', description: 'Celular de quien escribió (GENERAL) o de la cuenta reportada (USER)' }) phone?: string;
}
class AdminSupportTicketDto extends SupportTicketListItemDto {
  @ApiProperty({ type: () => TicketRelatedDto, nullable: true, description: 'null si la entidad ya no existe o el tipo no aplica' }) related: TicketRelatedDto | null;
}
export class AdminSupportTicketPageDto {
  @ApiProperty({ type: () => [AdminSupportTicketDto] }) data: AdminSupportTicketDto[];
  @ApiProperty({ example: 3 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 50 }) limit: number;
}

// ───────────────────────────── Repartidor ─────────────────────────────

class RiderPickupStoreDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Zona de recojo (GET /delivery-zones). Con el pin, obligatoria para vender' }) pickupZoneId: string | null;
  @ApiPropertyOptional({ type: () => DeliveryZoneViewEntity, nullable: true }) pickupZone?: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: String, nullable: true, example: null }) pickupReference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-16.495700' }) pickupLat: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-68.133600' }) pickupLng: string | null;
  @ApiProperty({ type: String, nullable: true, example: '70000000' }) pickupPhone: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Lun a Sáb 9:00–19:00' }) pickupHours: string | null;
}
class RiderOrderProductDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiProperty({ type: [String], example: [] }) imageUrls: string[];
  @ApiProperty({ type: () => RiderPickupStoreDto, description: 'Tienda y su ubicación de recojo (zona + pin)' }) seller: RiderPickupStoreDto;
}
class RiderOrderDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty({ type: String, nullable: true, example: 'M' }) size: string | null;
  @ApiProperty({ enum: DeliveryStatus, example: 'READY_FOR_PICKUP' }) deliveryStatus: DeliveryStatus;
  @ApiProperty({ enum: PaymentStatus, example: 'HELD_IN_ESCROW' }) paymentStatus: PaymentStatus;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) readyAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) pickedUpAt: string | null;
  @ApiProperty({ type: () => RiderOrderProductDto }) product: RiderOrderProductDto;
}
export class RiderShipmentDto extends ShipmentEntity {
  @ApiProperty({ enum: ['PICKUP', 'DROPOFF'], nullable: true, example: 'PICKUP', description: 'Solo en el pool: PICKUP = recoger en tiendas; DROPOFF = entregar un interciudad que llegó. null fuera del pool' })
  leg: 'PICKUP' | 'DROPOFF' | null;
  @ApiProperty({ type: String, nullable: true, example: 'Daniela Rojas', description: 'Nombre del comprador (null en el pool)' }) buyerName: string | null;
  @ApiProperty({ type: () => [RiderOrderDto], description: 'Órdenes pagadas del envío, con la tienda y su ubicación de recojo' }) orders: RiderOrderDto[];
}
export class RiderShipmentActionDto extends RiderShipmentDto {
  @ApiProperty({ example: 'Envío asignado. Recoge cada pedido en su tienda.' }) message: string;
  @ApiPropertyOptional({ example: true, description: 'Solo en pickup: todas las órdenes del envío ya fueron recogidas' }) shipmentPickedUp?: boolean;
}
export class DeliverShipmentResponseDto {
  @ApiProperty({ example: 'Entrega confirmada' }) message: string;
  @ApiProperty({ type: () => RiderShipmentDto }) shipment: RiderShipmentDto;
  @ApiProperty({ example: '2026-10-01T14:00:00.000Z', description: 'Hasta cuándo el comprador puede reclamar; después se libera el pago' }) confirmationDeadline: string;
}

// ───────────────────────────── Admin: reparto ─────────────────────────────

class AdminRiderUserDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'repartidor1@mail.com' }) email: string;
  @ApiProperty({ example: 'Carlos Mamani' }) displayName: string;
  @ApiProperty({ example: '70000001' }) phone: string;
  @ApiProperty({ enum: AccountStatus, example: 'ACTIVE' }) status: AccountStatus;
}
export class AdminRiderDto extends DeliveryProfileEntity {
  @ApiProperty({ type: () => AdminRiderUserDto }) user: AdminRiderUserDto;
}
export class AdminShipmentListDto {
  @ApiProperty({ type: () => [RiderShipmentDto] }) data: RiderShipmentDto[];
  @ApiProperty({ example: 37 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}
export class AdminShipmentActionDto extends ShipmentEntity {
  @ApiProperty({ example: 'Repartidor asignado' }) message: string;
}
class DeliveryReportItemDto {
  @ApiProperty({ example: UUID }) deliveryProfileId: string;
  @ApiProperty({ type: () => AdminRiderDto, nullable: true }) rider: AdminRiderDto | null;
  @ApiProperty({ example: 12, description: 'Envíos distintos en los que participó' }) deliveries: number;
  @ApiProperty({ example: 10, description: 'Recojos en tienda' }) pickups: number;
  @ApiProperty({ example: 12, description: 'Entregas al comprador' }) dropoffs: number;
  @ApiProperty({ type: [String], example: [UUID] }) shipments: string[];
  @ApiProperty({ type: String, example: '180', description: 'Suma de delivery + interciudad de sus envíos (Decimal como string)' }) collectedFees: string;
  @ApiProperty({ example: 3, description: 'De sus envíos, cuántos fueron con delivery prioritario' }) priorityDeliveries: number;
  @ApiProperty({ type: String, example: '75', description: 'Lo cobrado por delivery prioritario en sus envíos' }) priorityFees: string;
}
class DeliveryReportTypeTotalsDto {
  @ApiProperty({ example: 30 }) shipments: number;
  @ApiProperty({ type: String, example: '450', description: 'delivery + interciudad cobrado' }) fees: string;
}
class DeliveryReportByTypeDto {
  @ApiProperty({ type: () => DeliveryReportTypeTotalsDto }) STANDARD: DeliveryReportTypeTotalsDto;
  @ApiProperty({ type: () => DeliveryReportTypeTotalsDto }) PRIORITY: DeliveryReportTypeTotalsDto;
}
export class DeliveryReportDto {
  @ApiProperty({ example: '2026-10-01T00:00:00.000Z' }) from: string;
  @ApiProperty({ example: '2026-10-31T23:59:59.999Z' }) to: string;
  @ApiProperty({ example: 40 }) totalShipments: number;
  @ApiProperty({ type: String, example: '600', description: 'Total cobrado por delivery en el rango (cada envío una vez)' }) totalFees: string;
  @ApiProperty({ type: () => DeliveryReportByTypeDto, description: 'Envíos y cobros separados por delivery normal y prioritario' }) byDeliveryType: DeliveryReportByTypeDto;
  @ApiProperty({ type: () => [DeliveryReportItemDto], description: 'Un ítem por repartidor, más entregas primero' }) items: DeliveryReportItemDto[];
}

// ───────────────────────────── Encargados ─────────────────────────────

class StaffMetricsBucketDto {
  @ApiProperty({ example: '2026-10-01T15:00:00.000Z', description: 'Inicio de la hora (UTC) o día YYYY-MM-DD (hora de Bolivia)' }) bucket: string;
  @ApiProperty({ example: 14 }) replies: number;
  @ApiProperty({ example: 5 }) answeredChats: number;
  @ApiProperty({ type: 'integer', nullable: true, example: 95 }) avgResponseSec: number | null;
}
class StaffMetricsTotalsDto {
  @ApiProperty({ example: 120, description: 'Mensajes enviados' }) replies: number;
  @ApiProperty({ example: 40, description: 'Conversaciones atendidas (colas del comprador respondidas)' }) answeredChats: number;
  @ApiProperty({ type: 'integer', nullable: true, example: 80, description: 'Tiempo medio de respuesta (s)' }) avgResponseSec: number | null;
  @ApiProperty({ example: 9, description: 'Horas con actividad' }) activeHours: number;
  @ApiProperty({ example: 13.3 }) repliesPerActiveHour: number;
  @ApiProperty({ example: 25 }) maxRepliesInAnHour: number;
}
class StaffMetricsItemDto {
  @ApiProperty({ example: UUID, description: 'User.id' }) staffUserId: string;
  @ApiProperty({ example: 'encargado@tienda.com' }) email: string;
  @ApiProperty({ example: 'Lucía Quispe' }) displayName: string;
  @ApiProperty({ enum: ['OWNER', 'STAFF'], example: 'STAFF' }) role: string;
  @ApiProperty({ type: () => StaffMetricsTotalsDto }) totals: StaffMetricsTotalsDto;
  @ApiProperty({ type: () => [StaffMetricsBucketDto] }) series: StaffMetricsBucketDto[];
}
export class StaffMetricsResponseDto {
  @ApiProperty({ example: DATE }) from: string;
  @ApiProperty({ example: DATE }) to: string;
  @ApiProperty({ enum: ['hour', 'day'], example: 'hour' }) granularity: string;
  @ApiProperty({ enum: ['UTC', 'America/La_Paz'], example: 'UTC' }) timezone: string;
  @ApiProperty({ type: () => [StaffMetricsItemDto], description: 'Un ítem por encargado (y el dueño), más mensajes primero' }) items: StaffMetricsItemDto[];
}

// ───────────────────────────── Catálogo ─────────────────────────────

export class MeasurementFieldsDto {
  @ApiProperty({ example: UUID }) subcategoryId: string;
  @ApiProperty({ example: UUID }) categoryId: string;
  @ApiProperty({ example: true }) requiresMeasurements: boolean;
  @ApiProperty({ example: 'cm' }) unit: string;
  @ApiProperty({ type: [String], example: ['largo', 'ancho_pecho'], description: 'Obligatorias por talla' }) required: string[];
  @ApiProperty({ type: [String], example: ['largo', 'ancho', 'ancho_pecho', 'hombros'], description: 'Todas las aceptadas' }) allowed: string[];
}

/** Tarjeta de producto (mismo formato que GET /products). */
export class CatalogProductDto extends ProductCardDto {}
class CatalogGroupDto {
  @ApiProperty({ example: '2026-09-28', description: 'Día de publicación (hora de Bolivia)' }) date: string;
  @ApiProperty({ type: () => [ProductCardDto] }) products: ProductCardDto[];
}
export class StoreCatalogResponseDto {
  @ApiPropertyOptional({ type: () => [ProductCardDto], description: 'Sin groupBy' }) data?: ProductCardDto[];
  @ApiPropertyOptional({ type: () => [CatalogGroupDto], description: 'Con groupBy=day' }) groups?: CatalogGroupDto[];
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Cursor de la página siguiente (null = no hay más)' }) nextCursor: string | null;
}

// ───────────────────────────── Destacados ─────────────────────────────

export class FeaturedAvailabilityDto {
  @ApiProperty({ example: UUID }) rateId: string;
  @ApiProperty({ type: String, example: '10' }) pricePerDay: string;
  @ApiProperty({ type: String, example: '70', description: 'pricePerDay × days' }) amount: string;
  @ApiProperty({ example: 1 }) minDays: number;
  @ApiProperty({ example: 30 }) maxDays: number;
  @ApiProperty({ type: 'integer', nullable: true, example: 8 }) maxSlots: number | null;
  @ApiProperty({ type: 'integer', nullable: true, example: 3, description: 'null = sin límite' }) slotsLeft: number | null;
  @ApiProperty({ example: true }) available: boolean;
  @ApiProperty({ example: DATE }) startsAt: string;
  @ApiProperty({ example: DATE }) endsAt: string;
}

class PlacementProductDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiProperty({ type: [String], example: [] }) imageUrls: string[];
}
class PlacementPaymentDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: IntentStatus, example: 'PAID' }) status: IntentStatus;
  @ApiPropertyOptional({ example: 'data:image/png;base64,...', description: 'Solo en «Mis destacados» mientras está AWAITING_PAYMENT' }) qrCodeUrl?: string;
  @ApiProperty({ example: DATE }) qrExpiresAt: string;
  @ApiProperty({ type: String, example: '0' }) refundedAmount: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) paidAt: string | null;
}
export class FeaturedPlacementEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ enum: FeaturedTarget, example: 'PRODUCT' }) target: FeaturedTarget;
  @ApiProperty({ type: String, nullable: true, example: UUID }) productId: string | null;
  @ApiProperty({ example: UUID }) rateId: string;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: null, description: 'Departamento de la tarifa (null = nacional)' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: "null en los destacados de premio" }) paymentIntentId: string | null;
  @ApiProperty({ type: String, example: '10' }) pricePerDay: string;
  @ApiProperty({ example: 7 }) days: number;
  @ApiProperty({ type: String, example: '70' }) amount: string;
  @ApiProperty({ type: String, example: '0', description: 'Monto devuelto (cancelación con reembolso prorrateado)' }) refundedAmount: string;
  @ApiProperty({ example: DATE }) startsAt: string;
  @ApiProperty({ example: DATE }) endsAt: string;
  @ApiProperty({ enum: PlacementStatus, example: 'SCHEDULED' }) status: PlacementStatus;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) expiryNotifiedAt: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: () => PlacementProductDto, nullable: true }) product: PlacementProductDto | null;
  @ApiProperty({ type: () => StoreMiniDto }) seller: StoreMiniDto;
  @ApiProperty({ type: () => PlacementPaymentDto, nullable: true, description: 'null en los destacados de premio' }) paymentIntent: PlacementPaymentDto | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Premio canjeado (1 destacado cada N ventas)' }) creditId: string | null;
  @ApiProperty({ example: false, description: 'true = destacado de premio: monto 0, sin QR; cancelarlo no reembolsa' }) isReward: boolean;
}
export class FeaturedPurchaseResponseDto {
  @ApiProperty({ type: () => FeaturedPlacementEntity }) placement: FeaturedPlacementEntity;
  @ApiProperty({ type: () => PaymentIntentEntity, description: 'QR del destacado (purpose=FEATURED)' }) paymentIntent: PaymentIntentEntity;
  @ApiProperty({ type: () => QrDataDto }) qrData: QrDataDto;
  @ApiProperty({ example: UUID, description: 'Igual a paymentIntent.id' }) paymentIntentId: string;
  @ApiProperty({ example: DATE }) qrExpiresAt: string;
}
export class FeaturedCancelResponseDto extends FeaturedPlacementEntity {
  @ApiProperty({ example: 'Destacado cancelado' }) message: string;
  @ApiProperty({ type: String, example: '30', description: 'Monto devuelto ahora' }) refunded: string;
}
class FeaturedRevenueDayDto {
  @ApiProperty({ example: '2026-10-01', description: 'Día (hora de Bolivia)' }) date: string;
  @ApiProperty({ type: String, example: '140' }) amount: string;
  @ApiProperty({ example: 2 }) count: number;
}
export class FeaturedRevenueDto {
  @ApiProperty({ example: DATE }) from: string;
  @ApiProperty({ example: DATE }) to: string;
  @ApiProperty({ type: String, example: '980' }) total: string;
  @ApiProperty({ example: 14 }) count: number;
  @ApiProperty({ type: () => [FeaturedRevenueDayDto] }) days: FeaturedRevenueDayDto[];
}

// ───────────────────────────── Vistas / portada ─────────────────────────────

export class RecordViewResponseDto {
  @ApiProperty({ example: true, description: 'false si ya se contó en los últimos 30 min o es el dueño/encargado' }) counted: boolean;
}

class HomeSellerDto {
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
}
class HomeCategoryDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Ropa' }) name: string;
}
export class HomeFeaturedItemDto {
  @ApiProperty({ example: UUID, description: 'Product.id (type=products) o SellerProfile.id (type=stores)' }) id: string;
  @ApiProperty({ example: true, description: 'true = destacado pagado vigente' }) sponsored: boolean;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
  @ApiProperty({ example: 120 }) viewCount: number;
  // type=products
  @ApiPropertyOptional({ example: 'Polera oversize', description: 'Solo productos' }) title?: string;
  @ApiPropertyOptional({ type: String, example: '100', description: 'Solo productos' }) price?: string;
  @ApiPropertyOptional({ type: [String], description: 'Solo productos' }) imageUrls?: string[];
  @ApiPropertyOptional({ example: 10, description: 'Solo productos' }) stockAvailable?: number;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true, description: 'Solo productos' }) publishedAt?: string | null;
  @ApiPropertyOptional({ example: UUID, description: 'Solo productos' }) sellerId?: string;
  @ApiPropertyOptional({ type: () => HomeSellerDto, description: 'Solo productos' }) seller?: HomeSellerDto;
  @ApiPropertyOptional({ type: () => [OfferEntity], description: 'Solo productos: oferta vigente (0 o 1)' }) offers?: OfferEntity[];
  // type=stores
  @ApiPropertyOptional({ example: 123 }) followersCount?: number;
  @ApiPropertyOptional({ example: 'Tienda Don Pepe', description: 'Solo tiendas' }) storeName?: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Solo tiendas' }) logoUrl?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Solo tiendas' }) bannerUrl?: string | null;
  @ApiPropertyOptional({ example: true, description: 'Solo tiendas: KYC aprobado' }) isVerified?: boolean;
  @ApiPropertyOptional({ type: () => HomeCategoryDto, nullable: true, description: 'Solo tiendas' }) storeCategory?: HomeCategoryDto | null;
}
export class HomeFeaturedResponseDto {
  @ApiProperty({ enum: ['products', 'stores'], example: 'products' }) type: string;
  @ApiProperty({ type: () => [HomeFeaturedItemDto], description: 'Primero los destacados pagados, luego los más vistos de 7 días' }) items: HomeFeaturedItemDto[];
}

export class HomeOffersResponseDto {
  @ApiProperty({ enum: ['products'], example: 'products' }) type: 'products';
  @ApiProperty({ type: () => [HomeFeaturedItemDto], description: 'Productos con una oferta vigente. Todos tienen sponsored: false.' }) items: HomeFeaturedItemDto[];
}

// ───────────────────────────── Favoritos ─────────────────────────────

export class FavoriteDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) productId: string;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: () => ProductCardWithStatusDto, description: 'Tarjeta de producto + status (PAUSED / BANNED también se listan)' }) product: ProductCardWithStatusDto;
}
export class FavoriteIdsDto {
  @ApiProperty({ type: [String], example: [UUID] }) productIds: string[];
}

