import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryStatus, DeliveryType, IntentStatus, PaymentStatus, ProductStatus, RiderType } from '@prisma/client';
import { OrderDetailDto, MeResponseDto } from './responses';
import { ProductEntity, SupportTicketEntity } from './entities';

/**
 * Respuestas de los pedidos del front del 2026-10-15: cambio de correo/celular,
 * ganancias del repartidor, búsqueda de órdenes y moderación (admin) y
 * enlaces para compartir.
 */

const UUID = '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70';
const DATE = '2026-10-15T18:00:00.000Z';

// ───────────────────────────── Cambio de correo / celular ─────────────────────────────

export class ContactChangeRequestedDto {
  @ApiProperty({ example: UUID, description: 'Usar en POST /users/me/contact-change/:changeId/confirm' }) changeId: string;
  @ApiProperty({ enum: ['EMAIL', 'SMS'], example: 'EMAIL', description: 'Por dónde se envió el código (hoy siempre EMAIL: no hay proveedor de SMS)' }) channel: 'EMAIL' | 'SMS';
  @ApiProperty({ example: 'nu***@correo.com', description: 'Correo (enmascarado) de la cuenta al que se envió el código' }) sentTo: string;
  @ApiProperty({ example: DATE, description: '10 minutos' }) expiresAt: string;
}

export class ContactChangeConfirmedDto extends MeResponseDto {
  @ApiProperty({ example: 'eyJhbGciOi...', description: 'Token NUEVO: los anteriores (incluido el que hizo esta llamada) ya no valen' }) accessToken: string;
}

// ───────────────────────────── Ganancias del repartidor ─────────────────────────────

class RiderEarningsTotalsDto {
  @ApiProperty({ example: 12, description: 'Envíos entregados en los que participé (recojo y/o entrega)' }) deliveries: number;
  @ApiProperty({ example: 3, description: 'De esos envíos, recojos hechos por mí (prioritario o directo)' }) pickups: number;
  @ApiProperty({ example: 12, description: 'Entregas al comprador hechas por mí' }) dropoffs: number;
  @ApiProperty({ example: 20, description: 'Recojos en tiendas de mis rutas estándar (el paquete va al depósito)' }) pickupStops: number;
  @ApiProperty({ example: 2 }) priorityDeliveries: number;
  @ApiProperty({ type: String, example: '180', description: 'Delivery (+ interciudad) cobrado al comprador en esos envíos. Referencia: el pago al repartidor es fuera de la app' }) fees: string;
  @ApiProperty({ type: String, example: '50', description: 'Parte de `fees` por delivery prioritario' }) priorityFees: string;
  @ApiProperty({ example: 1, description: 'Entregas fallidas que registré' }) failed: number;
}
class RiderEarningsItemDto extends RiderEarningsTotalsDto {
  @ApiProperty({ example: '2026-10-13', description: 'Día, o lunes de la semana (groupBy=week), en hora de Bolivia' }) period: string;
}
export class RiderEarningsDto extends RiderEarningsTotalsDto {
  @ApiProperty({ example: '2026-09-15T04:00:00.000Z' }) from: string;
  @ApiProperty({ example: DATE }) to: string;
  @ApiProperty({ enum: ['day', 'week'], example: 'day' }) groupBy: 'day' | 'week';
  @ApiProperty({ example: 'America/La_Paz' }) timezone: string;
  @ApiProperty({ example: 'BOB' }) currency: string;
  @ApiProperty({ enum: RiderType, example: 'STANDARD' }) riderType: RiderType;
  @ApiProperty({ example: true, description: 'El pago al repartidor se hace fuera de la app (no hay saldo ni liquidación en el back)' }) paidOutsideApp: boolean;
  @ApiProperty({ type: () => [RiderEarningsItemDto], description: 'Solo períodos con actividad, del más antiguo al más reciente' }) items: RiderEarningsItemDto[];
}

// ───────────────────────────── Admin: órdenes ─────────────────────────────

class AdminOrderProductDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Polera oversize' }) title: string;
  @ApiProperty({ type: String, nullable: true, example: null }) imageUrl: string | null;
  @ApiProperty({ enum: ProductStatus, example: 'ACTIVE' }) status: ProductStatus;
}
class AdminOrderSellerDto {
  @ApiProperty({ example: UUID, description: 'SellerProfile.id' }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'tienda@mail.com' }) email: string | null;
  @ApiProperty({ type: String, nullable: true, example: '+59170000001' }) phone: string | null;
}
class AdminOrderBuyerDto {
  @ApiProperty({ example: UUID, description: 'BuyerProfile.id' }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ example: 'Daniela Rojas' }) displayName: string;
  @ApiProperty({ example: 'comprador@mail.com' }) email: string;
  @ApiProperty({ example: '+59170000003' }) phone: string;
}
class AdminOrderShipmentDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: DeliveryStatus }) status: DeliveryStatus;
  @ApiProperty({ enum: DeliveryType }) deliveryType: DeliveryType;
  @ApiProperty({ example: false }) isIntercity: boolean;
  @ApiProperty({ type: String, example: '15' }) deliveryFee: string;
  @ApiProperty({ type: String, example: '0' }) intercityFee: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) deliveredAt: string | null;
  @ApiProperty({ example: 'La Paz' }) destCity: string;
}
class AdminOrderIntentDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: IntentStatus }) status: IntentStatus;
  @ApiProperty({ type: String, example: '216' }) totalAmount: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) paidAt: string | null;
  @ApiProperty({ example: DATE }) qrExpiresAt: string;
}
class AdminOrderListItemDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, example: '200' }) totalAmount: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty({ type: String, nullable: true, example: 'M' }) size: string | null;
  @ApiProperty({ type: String, example: '1' }) serviceFeeAmount: string;
  @ApiProperty({ type: String, nullable: true, example: '5' }) commissionPercentage: string | null;
  @ApiProperty({ enum: DeliveryStatus }) deliveryStatus: DeliveryStatus;
  @ApiProperty({ enum: PaymentStatus }) paymentStatus: PaymentStatus;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) confirmationDeadline: string | null;
  @ApiProperty({ example: 1, description: 'Intento del pago a la tienda (sube solo tras un rechazo del banco)' }) payoutAttempt: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'El pago a la tienda falló (la orden queda retenida y el cron no la reintenta)' }) payoutFailedAt: string | null;
  @ApiProperty({ enum: ['NO_BANK_ACCOUNT', 'REJECTED', 'GATEWAY_ERROR'], nullable: true, example: null }) payoutFailureCode: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) payoutFailureReason: string | null;
  @ApiProperty({ example: UUID }) paymentIntentId: string;
  @ApiProperty({ example: UUID }) shipmentId: string;
  @ApiProperty({ type: () => AdminOrderProductDto }) product: AdminOrderProductDto;
  @ApiProperty({ type: () => AdminOrderSellerDto }) seller: AdminOrderSellerDto;
  @ApiProperty({ type: () => AdminOrderBuyerDto }) buyer: AdminOrderBuyerDto;
  @ApiProperty({ type: () => AdminOrderShipmentDto }) shipment: AdminOrderShipmentDto;
  @ApiProperty({ type: () => AdminOrderIntentDto }) paymentIntent: AdminOrderIntentDto;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Ticket de disputa abierto de la orden' }) openTicketId: string | null;
}
export class AdminOrderPageDto {
  @ApiProperty({ type: () => [AdminOrderListItemDto] }) data: AdminOrderListItemDto[];
  @ApiProperty({ example: 1 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}
export class AdminOrderDetailDto extends OrderDetailDto {
  @ApiProperty({ type: () => [SupportTicketEntity], description: 'Tickets ORDER de la orden (disputas), más recientes primero' }) tickets: SupportTicketEntity[];
}

// ───────────────────────────── Admin: moderación ─────────────────────────────

export class AdminModeratedProductDto extends ProductEntity {
  @ApiProperty({ example: 'Las fotos infringen las reglas de publicación', description: 'Motivo enviado a la tienda' }) moderationReason: string;
}

// ───────────────────────────── Compartir ─────────────────────────────

export class ShareConfigDto {
  @ApiProperty({ type: String, nullable: true }) videoUrlTemplate: string | null;
  @ApiProperty({ example: true, description: 'false = no mostrar «Compartir» (falta PUBLIC_WEB_URL)' }) enabled: boolean;
  @ApiProperty({ type: String, nullable: true, example: 'https://jota.bo' }) baseUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'https://jota.bo/p/{productId}' }) productUrlTemplate: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'https://jota.bo/t/{sellerId}' }) storeUrlTemplate: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'https://jota.bo/u/{userId}' }) userUrlTemplate: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'bo.jota.store' }) androidPackage: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'https://play.google.com/store/apps/details?id=bo.jota.store' }) androidStoreUrl: string | null;
  @ApiProperty({ type: [String], example: ['ABCDE12345.bo.jota.store'] }) iosAppIds: string[];
  @ApiProperty({ example: 'https://apps.apple.com/app/id6844052607' }) iosStoreUrl: string;
}
