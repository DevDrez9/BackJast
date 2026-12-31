import { ProductAudience } from '@prisma/client';
import { SaleOfferDto } from '../chat/dto/sale-offer.dto';
import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  AccountStatus,
  BolivianDepartment,
  BuyerTier,
  ChatStage,
  DeliveryStatus,
  DeliveryType,
  FulfillmentMode,
  IntentStatus,
  PaymentPurpose,
  KycStatus,
  OfferDiscountType,
  OfferStatus,
  PaymentStatus,
  ProductStatus,
  Role,
  BillingPeriod,
  SupportEntityType,
  SupportTicketStatus,
  FeaturedTarget,
  DevicePlatform,
  RiderType,
} from '@prisma/client';

/**
 * Esquemas de RESPUESTA que reflejan exactamente cómo Prisma serializa cada
 * modelo de `schema.prisma` a JSON:
 *
 * - `DateTime` → string ISO-8601 (`"2026-09-30T14:00:00.000Z"`).
 * - `Decimal`  → **string** (`"5500.5"`), NO number. El front debe hacer
 *   `Number(x)` / `parseFloat(x)` antes de operar o formatear.
 * - Campos opcionales (`String?`, `DateTime?`) → `null` cuando no tienen valor
 *   (vienen presentes en el JSON con valor null, no se omiten).
 *
 * Estos esquemas son SOLO documentación: no se usan para serializar.
 */

const UUID = '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70';
const DATE = '2026-09-30T14:00:00.000Z';
const DECIMAL = (example: string, description = 'Decimal serializado como string') => ({
  type: String,
  example,
  description,
});

// ───────────────────────────── Usuarios y perfiles ─────────────────────────────

/** Fila completa de User tal como la devuelve Prisma (incluye campos sensibles). */
export class UserRecordDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'user@market.com' }) email: string;
  @ApiProperty({ type: String, nullable: true, example: 'Daniela Rojas', description: 'Nombre visible. Las cuentas antiguas se completan con el derivado del correo' }) displayName: string | null;
  @ApiProperty({ example: '$2b$10$...', description: '⚠️ Hash bcrypt. Hoy se devuelve en algunos endpoints (ver doc de hallazgos); no usar en el front.' })
  passwordHash: string;
  @ApiProperty({ example: '+59177777777' }) phone: string;
  @ApiProperty({ enum: Role, isArray: true, example: ['BUYER'] }) roles: Role[];
  @ApiProperty({ enum: AccountStatus, example: 'ACTIVE' }) status: AccountStatus;
  @ApiProperty({ type: String, nullable: true, example: null }) profilePictureUrl: string | null;
  @ApiProperty({ example: 0, description: 'Infracciones del filtro de chat. 3 = baneo automático' }) strikes: number;
  @ApiProperty({ type: String, nullable: true, example: null, description: '⚠️ Secreto TOTP. No usar en el front.' }) twoFactorSecret: string | null;
  @ApiProperty({ example: false }) isTwoFactorEnabled: boolean;
  @ApiProperty({ example: 0 }) failedLoginAttempts: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) lockedUntil: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class PlanOptionEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) planId: string;
  @ApiProperty({ enum: BillingPeriod, example: 'MONTHLY', description: 'NONE = sin suscripción (solo comisión)' }) billingPeriod: BillingPeriod;
  @ApiProperty(DECIMAL('49', 'Precio del período en Bs (0 en NONE)')) price: string;
  @ApiProperty(DECIMAL('4', 'Comisión % por venta mientras rige esta opción')) commissionPercentage: string;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

/** Beneficio de un plan, listo para mostrar. */
export class PlanBenefitDto {
  @ApiProperty({ enum: ['EARNINGS_REPORT', 'FEATURED_EVERY_SALES', 'LIVES_WITHOUT_VERIFICATION'], example: 'FEATURED_EVERY_SALES' }) code: string;
  @ApiProperty({ example: '1 producto destacado gratis (7 días) cada 100 ventas' }) label: string;
  @ApiProperty({ example: false, description: 'true = se muestra pero todavía no funciona (lives)' }) comingSoon: boolean;
}

export class SubscriptionPlanEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'PRO', description: 'Código estable del plan' }) code: string;
  @ApiProperty({ example: 'Tienda Pro' }) name: string;
  @ApiProperty({ type: String, nullable: true, example: null }) description: string | null;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: true, description: 'Visible para que las tiendas lo elijan' }) isPublic: boolean;
  @ApiProperty({ example: false, description: 'Plan de toda tienda sin suscripción' }) isDefault: boolean;
  @ApiProperty({ type: Number, nullable: true, example: 50, description: 'Ventas por mes (null = sin límite)' }) salesLimitPerPeriod: number | null;
  @ApiProperty({ type: Number, nullable: true, example: null, description: 'null = ilimitado' }) activeProductsLimit: number | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Plan al que pasa la tienda al vencer (null = plan por defecto)' }) fallbackPlanId: string | null;
  @ApiProperty({ example: true, description: 'Beneficio: reporte de ganancias (GET /stores/me/earnings)' }) hasEarningsReport: boolean;
  @ApiProperty({ example: false, description: 'Beneficio PRÓXIMAMENTE: lives sin verificación (solo se muestra)' }) hasLivesWithoutVerification: boolean;
  @ApiProperty({ type: Number, nullable: true, example: 100, description: 'Beneficio: 1 destacado gratis cada N ventas (null = sin el beneficio)' }) featuredEverySales: number | null;
  @ApiProperty({ example: 7, description: 'Días del destacado de premio' }) featuredRewardDays: number;
  @ApiProperty({ example: 0 }) sortOrder: number;
  @ApiProperty({ type: () => [PlanOptionEntity] }) options: PlanOptionEntity[];
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

/** Zona de reparto (la escribe el admin) tal como se muestra en direcciones, envíos y rutas. */
export class DeliveryZoneViewEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Sopocachi' }) name: string;
  @ApiProperty({ example: 'SOP', description: 'Código corto impreso en la etiqueta' }) code: string;
  @ApiProperty({ example: '#E53935', description: 'Color de la zona (etiqueta QR, estantes, mapa)' }) color: string;
  @ApiProperty({ example: '#FFFFFF', description: 'Color de texto legible sobre `color`' }) textColor: string;
  @ApiProperty({ example: 'La Paz' }) city: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) department: BolivianDepartment;
}

/** Fila completa de SellerProfile (perfil de tienda). */
export class SellerProfileEntity {
  @ApiProperty({ example: UUID, description: 'sellerId — es el id que usan /reviews/seller/:sellerId, /stores/pickup/seller/:sellerId, etc.' }) id: string;
  @ApiProperty({ example: UUID, description: 'id del User dueño' }) userId: string;
  @ApiProperty({ example: 'Tienda-4821' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) bannerUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Ropa urbana importada. Envíos a todo el país.', description: '«Sobre la tienda»' }) description: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) storeCategoryId: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) storeSubcategoryId: string | null;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'Por definir' }) city: string | null;
  @ApiProperty({ enum: KycStatus, example: 'UNVERIFIED' }) kycStatus: KycStatus;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'CI cifrado (no legible)' }) kycCiNumber: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) kycPhotoUrl: string | null;
  @ApiProperty({ example: 0 }) kycOcrFails: number;
  @ApiProperty({ type: String, nullable: true, example: null }) bankName: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Cifrado' }) bankAccount: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Cifrado' }) bankCode: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Cifrado' }) accountNumber: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Zona de recojo (GET /delivery-zones). Con el pin, obligatoria para vender' }) pickupZoneId: string | null;
  @ApiPropertyOptional({ type: () => DeliveryZoneViewEntity, nullable: true }) pickupZone?: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: String, nullable: true, example: null }) pickupReference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-16.495700', description: 'Decimal como string' }) pickupLat: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-68.133600', description: 'Decimal como string' }) pickupLng: string | null;
  @ApiProperty({ type: String, nullable: true, example: '70000000' }) pickupPhone: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Lun a Sáb 9:00–19:00' }) pickupHours: string | null;
  @ApiProperty({ example: true }) autoReplyEnabled: boolean;
  @ApiProperty({ type: String, nullable: true, example: null }) autoReplyTemplate: string | null;
  @ApiProperty({ example: 0 }) viewCount: number;
  @ApiProperty({ example: UUID, description: 'Plan vigente de la tienda' }) planId: string;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class BuyerProfileEntity {
  @ApiProperty({ example: UUID, description: 'buyerId (≠ userId)' }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ enum: BuyerTier, example: 'FRECUENTE' }) tierLevel: BuyerTier;
  @ApiProperty(DECIMAL('0')) monthlySpentAmount: string;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: null }) preferredDepartment: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: null }) preferredCity: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class DeliveryProfileEntity {
  @ApiProperty({ example: UUID, description: 'DeliveryProfile.id (repartidor)' }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ example: true }) isVerified: boolean;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Moto' }) vehicleType: string | null;
  @ApiProperty({ type: String, nullable: true, example: '1234ABC' }) licensePlate: string | null;
  @ApiProperty({ enum: RiderType, example: 'STANDARD', description: 'PRIORITY: moto de delivery prioritario (tienda → comprador, se le asigna solo). STANDARD: rutas de recojo/entrega del depósito (se le asignan por turno)' }) riderType: RiderType;
  @ApiProperty({ enum: ['STAFF', 'ASSOCIATE'], example: 'STAFF', description: 'Personal de la empresa o asociado' }) employmentType: string;
  @ApiProperty({ example: DATE }) createdAt: string;
}

export class BuyerAddressEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) buyerId: string;
  @ApiProperty({ type: String, nullable: true, example: 'Casa' }) label: string | null;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ', description: 'Copiado de la zona' }) department: BolivianDepartment;
  @ApiProperty({ example: 'La Paz', description: 'Copiado de la zona' }) city: string;
  @ApiProperty({ type: String, nullable: true, example: UUID }) zoneId: string | null;
  @ApiProperty({ type: () => DeliveryZoneViewEntity, nullable: true }) zone: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: String, nullable: true, example: 'Portón negro, frente a la farmacia' }) reference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-16.510300' }) lat: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-68.126700' }) lng: string | null;
  @ApiProperty({ example: '70000000' }) phone: string;
  @ApiProperty({ type: String, nullable: true, example: '15:00', description: 'Desde qué hora puede recibir' }) receptionFrom: string | null;
  @ApiProperty({ type: String, nullable: true, example: '18:00', description: 'Hasta qué hora puede recibir' }) receptionTo: string | null;
  @ApiProperty({ example: false, description: 'Dirección vieja sin zona o sin pin: hay que completarla antes de comprar' }) needsUpdate: boolean;
  @ApiProperty({ example: true }) isDefault: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

// ───────────────────────────── Catálogo ─────────────────────────────

export class SubcategoryEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ type: [String], example: ['largo', 'ancho_pecho'], description: 'Medidas de ropa obligatorias' }) measurementFields: string[];
  @ApiProperty({ example: 'Smartphones' }) name: string;
  @ApiProperty({ type: String, nullable: true, example: null }) imageUrl: string | null;
  @ApiProperty({ example: UUID }) categoryId: string;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class CategoryEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: false, description: 'Si los productos de tiendas de esta categoría deben traer medidas' }) requiresMeasurements: boolean;
  @ApiProperty({ example: 'Electrónica' }) name: string;
  @ApiProperty({ type: String, nullable: true, example: null }) imageUrl: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class CategoryWithSubcategoriesDto extends CategoryEntity {
  @ApiProperty({ type: () => [SubcategoryEntity], description: 'Solo subcategorías no eliminadas' })
  subcategories: SubcategoryEntity[];
}

/** Lo que ve el público (catálogo, detalle de producto): sin fechas internas. */
export class PublicSubcategoryDto extends OmitType(SubcategoryEntity, ['createdAt', 'updatedAt', 'deletedAt'] as const) {}
export class PublicCategoryDto extends OmitType(CategoryEntity, ['createdAt', 'updatedAt', 'deletedAt'] as const) {}
export class PublicCategoryWithSubcategoriesDto extends PublicCategoryDto {
  @ApiProperty({ type: () => [PublicSubcategoryDto], description: 'Solo subcategorías no eliminadas' })
  subcategories: PublicSubcategoryDto[];
}
export class PublicSubcategoryWithCategoryDto extends PublicSubcategoryDto {
  @ApiProperty({ type: () => PublicCategoryDto }) category: PublicCategoryDto;
}

export class SubcategoryWithCategoryDto extends SubcategoryEntity {
  @ApiProperty({ type: () => CategoryEntity }) category: CategoryEntity;
}

export class OfferEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) productId: string;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ enum: OfferDiscountType, example: 'PERCENTAGE' }) discountType: OfferDiscountType;
  @ApiProperty(DECIMAL('15', 'Porcentaje (1–90) o monto fijo en Bs, según discountType')) discountValue: string;
  @ApiProperty({ example: DATE }) startsAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: '2026-10-15T23:59:59.000Z' }) endsAt: string | null;
  @ApiProperty({ type: Number, nullable: true, example: 50 }) salesLimit: number | null;
  @ApiProperty({ example: 0 }) unitsSold: number;
  @ApiProperty({ enum: OfferStatus, example: 'ACTIVE' }) status: OfferStatus;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class ProductEntity {
  @ApiProperty({ enum: ProductAudience, nullable: true }) audience: ProductAudience | null;
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Samsung Galaxy S23' }) title: string;
  @ApiProperty({ example: 'Teléfono nuevo de 256GB' }) description: string;
  @ApiProperty({ nullable: true, maxLength: 500, type: String }) chatGreeting: string | null;
  @ApiProperty(DECIMAL('5500.5', 'Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0]')) price: string;
  @ApiProperty({ example: 10 }) stockAvailable: number;
  @ApiProperty({ example: 0, description: 'Unidades apartadas por órdenes esperando pago (AWAITING_QR)' }) stockReserved: number;
  @ApiProperty({ type: [String], example: ['http://localhost:3003/uploads/products/uuid.webp'] }) imageUrls: string[];
  @ApiProperty({
    type: Object,
    nullable: true,
    example: { unit: 'cm', sizes: { M: { largo: 70, ancho_pecho: 51, hombros: 44, largo_manga: 21 } } },
    description: 'Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas)',
  })
  measurements: Record<string, any> | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE, description: 'Primera vez que quedó ACTIVE; ordena el catálogo' }) publishedAt: string | null;
  @ApiProperty({ example: 120, description: 'Vistas acumuladas' }) viewCount: number;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) department: BolivianDepartment;
  @ApiProperty({ example: 'El Alto' }) city: string;
  @ApiProperty({ enum: ProductStatus, example: 'ACTIVE' }) status: ProductStatus;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ example: UUID }) subcategoryId: string;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

// ───────────────────────────── Órdenes / pagos ─────────────────────────────

export class PaymentIntentEntity {
  @ApiProperty({ example: UUID, description: 'transactionId del QR (un QR por checkout o por compra de destacado)' }) id: string;
  @ApiProperty({ enum: PaymentPurpose, example: 'CHECKOUT' }) purpose: PaymentPurpose;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'BuyerProfile.id (CHECKOUT); null en destacados' }) buyerId: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'SellerProfile.id (FEATURED); null en checkouts' }) sellerId: string | null;
  @ApiProperty(DECIMAL('200', 'Suma de productos')) itemsAmount: string;
  @ApiProperty(DECIMAL('25', 'Suma de envíos')) deliveryAmount: string;
  @ApiProperty(DECIMAL('2', 'Tarifa de servicio: 1 Bs por producto distinto (no se devuelve en disputas)')) serviceFeeAmount: string;
  @ApiProperty(DECIMAL('227', 'Total del QR (productos + envíos + tarifa de servicio)')) totalAmount: string;
  @ApiProperty(DECIMAL('0', 'Monto ya devuelto al pagador (reembolsos totales o parciales)')) refundedAmount: string;
  @ApiProperty({ enum: IntentStatus, example: 'AWAITING_PAYMENT' }) status: IntentStatus;
  @ApiPropertyOptional({ example: 'data:image/png;base64,iVBORw0...', description: 'Solo lo ve el dueño del QR mientras se puede pagar' }) qrCodeUrl?: string;
  @ApiProperty({ example: '2026-09-30T14:15:00.000Z', description: 'Vence a los 15 min: el checkout queda EXPIRED y el stock se libera. Un pago que llegue después puede recuperar la compra (ver /payment-intents)' }) qrExpiresAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'Cuándo se confirmó el pago' }) paidAt: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'SellerSubscription.id (purpose SUBSCRIPTION)' }) subscriptionId: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

/** Repartidor visible para comprador, tienda y admin. */
export class RiderContactDto {
  @ApiProperty({ example: UUID, description: 'DeliveryProfile.id' }) id: string;
  @ApiProperty({ example: 'Carlos Mamani' }) displayName: string;
  @ApiProperty({ example: '+59170000001' }) phone: string;
  @ApiProperty({ type: String, nullable: true, example: 'Moto' }) vehicleType: string | null;
  @ApiProperty({ type: String, nullable: true, example: '1234ABC' }) licensePlate: string | null;
}

export class ShipmentEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) paymentIntentId: string;
  @ApiProperty({ enum: DeliveryStatus, example: 'AWAITING_STORE' }) status: DeliveryStatus;
  @ApiProperty({ example: false, description: 'true si la tienda está en otra zona de reparto (se suma envío + delivery extra)' }) isIntercity: boolean;
  @ApiProperty({
    enum: DeliveryType,
    example: 'STANDARD',
    description: 'Delivery elegido en el checkout. PRIORITY = tarifa prioritaria (solo local): sale primero para los repartidores',
  })
  deliveryType: DeliveryType;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) originDepartment: BolivianDepartment;
  @ApiProperty({ example: 'La Paz' }) originCity: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) destDepartment: BolivianDepartment;
  @ApiProperty({ example: 'La Paz' }) destCity: string;
  @ApiProperty({ example: 'LA_PAZ:la paz el alto', description: 'Zona de reparto de origen (define qué repartidores ven el envío). La Paz y El Alto comparten zona' }) originZone: string;
  @ApiProperty({ example: 'LA_PAZ:la paz el alto', description: 'Zona de reparto de destino' }) destZone: string;
  @ApiProperty({ example: UUID, description: 'BuyerProfile.id' }) buyerId: string;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'Zona de entrega (color en la etiqueta)' }) dropoffZoneId: string | null;
  @ApiPropertyOptional({ type: () => DeliveryZoneViewEntity, nullable: true }) dropoffZone?: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: String, nullable: true, example: '15:00', description: 'Horario de recepción del comprador (desde)' }) receptionFrom: string | null;
  @ApiProperty({ type: String, nullable: true, example: '18:00', description: 'Horario de recepción del comprador (hasta)' }) receptionTo: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Edificio azul, piso 3' }) dropoffReference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-16.510300', description: 'Decimal como string' }) dropoffLat: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-68.126700', description: 'Decimal como string' }) dropoffLng: string | null;
  @ApiProperty({ example: '70000000' }) dropoffPhone: string;
  @ApiProperty({ type: String, nullable: true }) pickupDeliveryId: string | null;
  @ApiProperty({ type: String, nullable: true }) dropoffDeliveryId: string | null;
  @ApiPropertyOptional({ type: () => RiderContactDto, nullable: true, description: 'Repartidor que recoge en la(s) tienda(s)' }) pickupRider?: RiderContactDto | null;
  @ApiPropertyOptional({ type: () => RiderContactDto, nullable: true, description: 'Repartidor que entrega al comprador (en un envío local es el mismo que recoge)' }) dropoffRider?: RiderContactDto | null;
  @ApiProperty({ type: String, nullable: true, example: null }) carrierName: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) carrierTrackingCode: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Foto del comprobante de la encomienda (interciudad)' }) carrierReceiptUrl: string | null;
  @ApiProperty(DECIMAL('15', 'Costo de delivery cobrado: tarifa normal o prioritaria según deliveryType')) deliveryFee: string;
  @ApiProperty(DECIMAL('0', 'Interciudad: envío + delivery extra')) intercityFee: string;
  @ApiProperty({ example: 0, description: 'Días estimados del transporte interciudad (0 = local)' }) estimatedDays: number;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Estándar: depósito de origen (donde se consolida). null en prioritario' }) originWarehouseId: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Interciudad: depósito de la ciudad destino' }) destWarehouseId: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'Estándar: día en que se recoge en la tienda y sale a reparto' }) estimatedDispatchDate: string | null;
  @ApiProperty({ example: 0, description: 'Intentos de PIN usados (máx. 5)' }) codeAttempts: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) assignedAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) pickedUpAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) dispatchedAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) arrivedAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) deliveredAt: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) failedReason: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Foto de la entrega que subió el repartidor' }) proofPhotoUrl: string | null;
  @ApiProperty({ example: false, description: 'true si en una disputa se le devolvió al comprador el costo del envío' }) deliveryFeeRefunded: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

export class OrderTicketEntity {
  @ApiProperty({ enum: FulfillmentMode }) fulfillmentMode: FulfillmentMode;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) sellerDeliveredAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) buyerConfirmedAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) sellerNotDeliveredAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) reviewRequestedAt: string | null;
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty(DECIMAL('200', 'Solo el producto: precio efectivo × cantidad. El envío está en shipment')) totalAmount: string;
  @ApiProperty({ example: 2 }) quantity: number;
  @ApiProperty({ type: String, nullable: true, example: 'M', description: 'Talla elegida (clave de product.measurements.sizes); null si el producto no tiene tallas' }) size: string | null;
  @ApiProperty({ type: String, nullable: true, example: '5', description: '% de comisión del plan de la tienda al comprar (Decimal como string). null en órdenes antiguas: se usa el plan vigente' }) commissionPercentage: string | null;
  @ApiProperty({ enum: DeliveryStatus, example: 'AWAITING_STORE' }) deliveryStatus: DeliveryStatus;
  @ApiProperty({ enum: PaymentStatus, example: 'AWAITING_QR' }) paymentStatus: PaymentStatus;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor' }) confirmationDeadline: string | null;
  @ApiPropertyOptional({ example: 1, description: 'Intento del pago a la tienda (sube solo tras un rechazo del banco)' }) payoutAttempt?: number;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true, example: null, description: 'El pago a la tienda falló: la orden queda HELD_IN_ESCROW hasta que la tienda cargue/corrija su cuenta o el admin lo reintente' }) payoutFailedAt?: string | null;
  @ApiPropertyOptional({ enum: ['NO_BANK_ACCOUNT', 'REJECTED', 'GATEWAY_ERROR'], nullable: true, example: null }) payoutFailureCode?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: null }) payoutFailureReason?: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) readyAt: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'User.id de quien marcó la orden lista (dueño o encargado)' }) readyById: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) pickedUpAt: string | null;
  @ApiProperty({ example: UUID, description: 'QR con el que se paga (compartido por todo el checkout)' }) paymentIntentId: string;
  @ApiProperty({ type: String, nullable: true, example: UUID }) shipmentId: string | null;
  @ApiProperty({ example: UUID, description: 'BuyerProfile.id' }) buyerId: string;
  @ApiProperty({ example: UUID }) productId: string;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Oferta aplicada al precio (si había una activa al comprar)' }) offerId: string | null;
  @ApiProperty(DECIMAL('2', 'Tarifa por tienda en la primera orden de esa tienda dentro del checkout')) serviceFeeAmount: string;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Depósito donde está el paquete (estándar)' }) warehouseId: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'LPZ-SOP-1A2B3C', description: 'Estante en el depósito' }) shelfCode: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) receivedAtWarehouseAt: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Parada de la ruta de recojo que lo levanta' }) pickupStopId: string | null;
  @ApiProperty({ example: 1, description: 'Versión de la etiqueta QR (sube al reimprimir)' }) labelVersion: number;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class PaymentLogEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ type: String, nullable: true, example: UUID }) orderId: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) sellerId: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) subscriptionPlanId: string | null;
  @ApiProperty({
    example: 'PAYOUT_COMPLETED',
    description:
      'PAYMENT_RECEIVED | PAYOUT_INITIATED | PAYOUT_COMPLETED | PAYOUT_FAILED | REFUND_COMPLETED | PARTIAL_REFUND_COMPLETED | SUBSCRIPTION_PENDING | SUBSCRIPTION_COMPLETED | SUBSCRIPTION_EXPIRED',
  })
  eventType: string;
  @ApiProperty(DECIMAL('10450.95')) amount: string;
  @ApiProperty({ type: String, nullable: true, example: 'BNB-REF-0001' }) providerRef: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'payout-<orderId>' }) idempotencyKey: string | null;
  @ApiProperty({ type: Object, nullable: true, example: null, description: 'Payload crudo de la pasarela' }) rawPayload: Record<string, any> | null;
  @ApiProperty({ example: DATE }) createdAt: string;
}

// ───────────────────────────── Carrito ─────────────────────────────

export class CartItemEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) cartId: string;
  @ApiProperty({ example: UUID }) productId: string;
  @ApiProperty({ example: 1 }) quantity: number;
  @ApiProperty({ type: String, nullable: true, example: 'M', description: 'Talla elegida; null si el producto no tiene tallas' }) size: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

// ───────────────────────────── Chat ─────────────────────────────

export class ChatSessionEntity {
  @ApiPropertyOptional({ type: SaleOfferDto }) activeOffer?: SaleOfferDto;
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: ChatStage, example: 'CONSULTA_NUEVA' }) stage: ChatStage;
  @ApiProperty({ example: 0 }) messageCount: number;
  @ApiProperty({ example: UUID, description: 'BuyerProfile.id' }) buyerId: string;
  @ApiProperty({ example: UUID, description: 'SellerProfile.id' }) sellerId: string;
  @ApiProperty({ example: UUID }) productId: string;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Primera orden ligada a la conversación' }) orderId: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Encargado que atiende la conversación (User.id)' }) assignedStaffId: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'Primer mensaje del comprador aún sin responder' }) firstUnansweredAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) lastBuyerMessageAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'Última vez que el comprador abrió la conversación' }) buyerLastReadAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'Última vez que la tienda (dueño o encargado) abrió la conversación' }) storeLastReadAt: string | null;
}

export class ChatAvatarBuyerDto {
  @ApiProperty() userId: string;
  @ApiProperty({ type: 'object', properties: { profilePictureUrl: { type: 'string', nullable: true } } })
  user: { profilePictureUrl: string | null };
}

export class ChatAvatarSellerDto {
  @ApiProperty() userId: string;
  @ApiProperty() storeName: string;
  @ApiProperty({ type: String, nullable: true }) logoUrl: string | null;
}

class MessageParticipantsDto {
  @ApiProperty({ type: ChatAvatarBuyerDto }) buyer: ChatAvatarBuyerDto;
  @ApiProperty({ type: ChatAvatarSellerDto }) seller: ChatAvatarSellerDto;
}

export class MessageEntity {
  @ApiProperty({ type: MessageParticipantsDto }) chatSession: MessageParticipantsDto;
  @ApiPropertyOptional({ type: SaleOfferDto }) offer?: SaleOfferDto;
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Hola, ¿sigue disponible?', description: 'Los insultos, correos y enlaces ajenos a WhatsApp detectados se reemplazan por •••' })
  content: string;
  @ApiProperty({ example: false }) flaggedByFilter: boolean;
  @ApiPropertyOptional({ example: true }) showDisclaimer?: boolean;
  @ApiProperty({ type: Object, nullable: true, description: 'Para PAYMENT_QR contiene imageUrl y expiresAt (ISO 8601). Para PAYMENT_PROOF contiene imageUrl' }) meta: Record<string, unknown> | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: UUID }) chatSessionId: string;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'User.id del remitente (null en AUTO_REPLY)' }) senderId: string | null;
  @ApiProperty({ enum: ['BUYER', 'SELLER', 'STAFF', 'AUTO_REPLY', 'SYSTEM', 'LOCATION', 'SALE_OFFER', 'PAYMENT_QR', 'PAYMENT_PROOF'], example: 'BUYER', description: 'El QR automático del live tiene senderId null' }) kind: string;
  @ApiProperty({ type: Number, nullable: true, example: 95, description: 'Segundos que tardó la tienda en responder (solo respuestas que atendieron una cola del comprador)' }) responseTimeSec: number | null;
}

// ───────────────────────────── Reseñas / soporte / notificaciones ─────────────────────────────

export class ReviewEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 5, minimum: 1, maximum: 5 }) rating: number;
  @ApiProperty({ type: String, nullable: true, example: 'Excelente producto y atención' }) comment: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) sellerReply: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) sellerRepliedAt: string | null;
  @ApiProperty({ type:String,nullable:true }) orderId: string|null;
  @ApiProperty({ type:String,nullable:true }) chatSessionId: string|null;
  @ApiProperty({ example: UUID }) buyerId: string;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null, description: 'No null = reseña eliminada/oculta' }) deletedAt: string | null;
}

export class SupportTicketEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID, description: 'User.id que creó el ticket' }) creatorId: string;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'User.id del ADMIN que lo tomó' }) supportAgentId: string | null;
  @ApiProperty({ enum: SupportEntityType, example: 'ORDER' }) entityType: SupportEntityType;
  @ApiProperty({ example: UUID, description: 'Id de la entidad del ticket (en GENERAL, el id del usuario que lo creó)' }) relatedEntityId: string;
  @ApiProperty({ enum: ['ACCOUNT', 'PAYOUT', 'RIDER', 'OTHER'], nullable: true, example: null, description: 'Solo GENERAL: tema de la consulta' }) topic: string | null;
  @ApiProperty({ example: 'El producto llegó dañado' }) reason: string;
  @ApiProperty({ enum: SupportTicketStatus, example: 'OPEN' }) status: SupportTicketStatus;
  @ApiProperty({ type: [String], example: [] }) imageUrls: string[];
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'REFUND_BUYER',
    description: 'Cómo se resolvió: REFUND_BUYER | PARTIAL_REFUND | RELEASE_TO_SELLER | REMOVE_REVIEW | DISMISS | DELIVERY_RETRY | PAYMENT_CONFIRMED | PAYMENT_RECOVERED | PAYMENT_REFUNDED | PAYMENT_REFUND_FAILED | PAYMENT_REJECTED',
  })
  resolutionAction: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Se devolvió el total al comprador' }) resolutionNote: string | null;
  @ApiProperty({ type: String, nullable: true, example: '150.5', description: 'Monto devuelto al comprador (Decimal como string)' }) refundedAmount: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) resolvedAt: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'BNB-889211', description: 'Solo PAYMENT: referencia del comprobante' }) reference: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Solo PAYMENT: foto del comprobante' }) receiptUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Solo PAYMENT: nota del usuario' }) note: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) deletedAt: string | null;
}

export class NotificationEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ example: 'Pago exitoso' }) title: string;
  @ApiProperty({ example: 'Tu pago para el pedido ... ha sido confirmado.' }) message: string;
  @ApiProperty({ example: false }) isRead: boolean;
  @ApiProperty({ example: 'ORDER', enum: ['SYSTEM', 'ORDER', 'PAYMENT', 'CHAT'] }) type: string;
  @ApiProperty({ type: String, nullable: true, example: '/orders/3f1c2a9e-...', description: 'Ruta sugerida del front a la que navegar' }) link: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

export class AuditLogEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'PRODUCTS', description: 'Primer segmento de la URL en mayúsculas (o el segundo si es /admin/...)' }) entity: string;
  @ApiProperty({ example: UUID }) entityId: string;
  @ApiProperty({ example: 'UPDATE', description: 'CREATE (POST) | UPDATE (PUT/PATCH) | DELETE' }) action: string;
  @ApiProperty({ type: String, nullable: true, example: UUID }) changedBy: string | null;
  @ApiProperty({ type: Object, nullable: true, example: null, description: 'Estado previo (datos sensibles enmascarados con ***)' }) oldData: Record<string, any> | null;
  @ApiProperty({ type: Object, nullable: true, example: { title: 'Nuevo título' }, description: 'Body enviado (sensibles con ***); incluye _error/_status si la operación falló' }) newData: Record<string, any> | null;
  @ApiProperty({ example: DATE }) createdAt: string;
}

// ───────────────────────────── Delivery / destacados / encargados ─────────────────────────────

export class DeliveryRateEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ', description: 'null = tarifa general' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz', description: 'null = todo el departamento' }) city: string | null;
  @ApiProperty(DECIMAL('15', 'Costo fijo del delivery (Bs)')) fee: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '25',
    description: 'Tarifa del delivery prioritario (Bs, Decimal como string). null = sin prioritario en esta tarifa',
  })
  priorityFee: string | null;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

export class IntercityRateEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) originDepartment: BolivianDepartment;
  @ApiProperty({ enum: BolivianDepartment, example: 'SANTA_CRUZ' }) destDepartment: BolivianDepartment;
  @ApiProperty(DECIMAL('25', 'Transporte entre ciudades (Bs)')) shippingFee: string;
  @ApiProperty(DECIMAL('10', 'Delivery extra en destino (Bs)')) extraDeliveryFee: string;
  @ApiProperty({ example: 2 }) estimatedDays: number;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

export class FeaturedRateEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: FeaturedTarget, example: 'PRODUCT' }) target: FeaturedTarget;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: null, description: 'null = todo el país' }) department: BolivianDepartment | null;
  @ApiProperty(DECIMAL('10', 'Precio por día (Bs)')) pricePerDay: string;
  @ApiProperty({ type: 'integer', nullable: true, example: 8, description: 'Cupos simultáneos; null = sin límite' }) maxSlots: number | null;
  @ApiProperty({ example: 1 }) minDays: number;
  @ApiProperty({ example: 30 }) maxDays: number;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

export class StoreStaffUserDto {
  @ApiProperty({ example: UUID, description: 'User.id del encargado' }) id: string;
  @ApiProperty({ example: 'encargado@tienda.com' }) email: string;
  @ApiProperty({ example: 'Lucía Quispe' }) displayName: string;
  @ApiProperty({ example: '70000002' }) phone: string;
  @ApiProperty({ type: String, nullable: true, example: null }) profilePictureUrl: string | null;
  @ApiProperty({ enum: AccountStatus, example: 'ACTIVE' }) status: AccountStatus;
}

export class StoreStaffEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID, description: 'SellerProfile.id' }) sellerId: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: false }) canPrepareOrders: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: () => StoreStaffUserDto }) user: StoreStaffUserDto;
}

export class UserDeviceEntity {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'fcm-token...' }) token: string;
  @ApiProperty({ enum: DevicePlatform, example: 'ANDROID' }) platform: DevicePlatform;
  @ApiProperty({ example: DATE }) lastSeenAt: string;
  @ApiProperty({ example: DATE }) createdAt: string;
}

