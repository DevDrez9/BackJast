import { ProductAudience } from '@prisma/client';
import { ChatAvatarBuyerDto, ChatAvatarSellerDto } from './entities';
import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { AccountStatus, BolivianDepartment, BuyerTier, DeliveryStatus, DeliveryType, FulfillmentMode, KycStatus, OfferDiscountType, PaymentStatus, ProductStatus, Role } from '@prisma/client';
import {
  BuyerProfileEntity,
  CartItemEntity,
  ChatSessionEntity,
  MessageEntity,
  DeliveryProfileEntity,
  PaymentIntentEntity,
  RiderContactDto,
  ShipmentEntity,
  NotificationEntity,
  OfferEntity,
  OrderTicketEntity,
  PaymentLogEntity,
  ProductEntity,
  SellerProfileEntity,
  SubcategoryEntity,
  SubcategoryWithCategoryDto,
  PublicSubcategoryWithCategoryDto,
  SubscriptionPlanEntity,
  UserRecordDto,
  DeliveryZoneViewEntity,
  PlanBenefitDto,
} from './entities';

const UUID = '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70';
const DATE = '2026-09-30T14:00:00.000Z';

// ───────────────────────────── Genéricos ─────────────────────────────

export class MessageResponseDto {
  @ApiProperty({ example: 'Operación realizada' }) message: string;
}

export class BatchCountDto {
  @ApiProperty({ example: 3, description: 'Cantidad de filas afectadas' }) count: number;
}

// ───────────────────────────── Auth ─────────────────────────────

export class AuthUserDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'user@market.com' }) email: string;
  @ApiProperty({ example: 'Daniela Rojas', description: 'Nombre visible (si no se indicó, derivado del correo)' }) displayName: string;
  @ApiProperty({ enum: Role, isArray: true, example: ['BUYER', 'SELLER'] }) roles: Role[];
}

export class AuthResponseDto {
  @ApiProperty({ example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...', description: 'JWT de sesión. Mandarlo como `Authorization: Bearer <accessToken>`' })
  accessToken: string;
  @ApiProperty({ type: () => AuthUserDto }) user: AuthUserDto;
}

export class TwoFactorRequiredDto {
  @ApiProperty({ example: '2FA required' }) message: string;
  @ApiProperty({ example: 'eyJhbGciOi...', description: 'Token temporal (5 min). Solo sirve para POST /auth/2fa/verify' }) tempToken: string;
}

export class TwoFactorSecretDto {
  @ApiProperty({ example: 'JBSWY3DPEHPK3PXP', description: 'Secreto base32 (para ingreso manual en la app autenticadora)' }) secret: string;
  @ApiProperty({ example: 'data:image/png;base64,iVBORw0KGgo...', description: 'QR como data URL, se puede poner directo en el src de una imagen' }) qrCode: string;
}

export class KycUploadResponseDto {
  @ApiProperty({ example: 'KYC en proceso de verificación (Pendiente)' }) message: string;
  @ApiProperty({ example: UUID }) userId: string;
}

// ───────────────────────────── Users ─────────────────────────────

class ExportBuyerProfileDto extends BuyerProfileEntity {
  @ApiProperty({ type: () => [OrderTicketEntity] }) orders: OrderTicketEntity[];
}
class ExportSellerProfileDto extends SellerProfileEntity {
  @ApiProperty({ type: () => [ProductEntity] }) products: ProductEntity[];
}
export class UserExportDto extends OmitType(UserRecordDto, ['passwordHash', 'twoFactorSecret'] as const) {
  @ApiProperty({ type: () => ExportBuyerProfileDto, nullable: true }) buyerProfile: ExportBuyerProfileDto | null;
  @ApiProperty({ type: () => ExportSellerProfileDto, nullable: true }) sellerProfile: ExportSellerProfileDto | null;
  @ApiProperty({ type: () => [NotificationEntity] }) notifications: NotificationEntity[];
}

// ───────────────────────────── Productos ─────────────────────────────

class SellerNameDto {
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
}

/** Calificación pública de una tienda (reseñas visibles). */
class SellerRatingFieldsDto {
  @ApiProperty({ example: 4.6, description: 'Promedio de reseñas visibles (0 sin reseñas), 2 decimales' }) averageRating: number;
  @ApiProperty({ example: 10 }) totalReviews: number;
  @ApiProperty({ example: true, description: 'KYC aprobado' }) isVerified: boolean;
}

export class ProductCardSellerDto extends SellerRatingFieldsDto {
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ example: UUID, description: 'SellerProfile.id' }) id: string;
  @ApiProperty({ example: 'Pet Andina' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
}

export class ProductCardOfferDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: OfferDiscountType, example: 'PERCENTAGE' }) discountType: OfferDiscountType;
  @ApiProperty({ type: String, example: '20', description: '% o Bs según discountType' }) discountValue: string;
  @ApiProperty({ type: String, example: '96', description: 'Precio final con la oferta (misma cuenta que el checkout, mínimo 1 Bs)' }) discountPrice: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE }) endsAt: string | null;
}

/**
 * Tarjeta de producto de los LISTADOS (GET /products, GET /stores/:id/catalog,
 * favoritos). Descripción, medidas y todas las fotos: solo en GET /products/:id.
 */
class BusinessSummary {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() color: string;
  @ApiProperty() icon: string;
  @ApiProperty({ type: String, nullable: true }) logoUrl: string | null;
}
class PublicBusiness extends BusinessSummary {
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty() productsCount: number;
}
export class ProductCardDto {
  @ApiProperty({type:BusinessSummary,nullable:true}) business:BusinessSummary|null;
  @ApiProperty({ enum: ProductAudience, nullable: true }) audience: ProductAudience | null;
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Falda plisada negro' }) title: string;
  @ApiProperty({ type: String, example: '120', description: 'Precio de lista en Bs (Decimal como string)' }) price: string;
  @ApiProperty({ type: String, nullable: true, example: 'https://…/products/uuid.webp', description: 'Primera foto' }) imageUrl: string | null;
  @ApiProperty({ example: 'La Paz' }) city: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) department: BolivianDepartment;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE }) publishedAt: string | null;
  @ApiProperty({ example: 120 }) viewCount: number;
  @ApiProperty({ example: 8 }) stockAvailable: number;
  @ApiProperty({ example: true, description: 'Se vende por talla (hay que elegirla en el detalle)' }) hasSizes: boolean;
  @ApiProperty({ example: true, description: 'false = no mostrar «Comprar ahora»/«Agregar al carrito» (sin stock o la tienda llegó al límite de ventas de su plan este mes)' }) purchasable: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['STORE_SALES_LIMIT', 'OUT_OF_STOCK'], example: null }) unavailableReason: 'STORE_SALES_LIMIT' | 'OUT_OF_STOCK' | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Texto para mostrar, p. ej. «La tienda Bijou Plus llegó a su límite de ventas de este mes…»' }) unavailableMessage: string | null;
  @ApiProperty({ type: () => ProductCardOfferDto, nullable: true, description: 'Oferta vigente o null' }) offer: ProductCardOfferDto | null;
  @ApiProperty({ type: () => ProductCardSellerDto }) seller: ProductCardSellerDto;
  @ApiProperty({ type: String, nullable: true, example: UUID }) categoryId: string | null;
  @ApiProperty({ example: UUID }) subcategoryId: string;
}

/** Tarjeta + estado (en favoritos se listan también los pausados / bajados). */
export class ProductCardWithStatusDto extends ProductCardDto {
  @ApiProperty({ enum: ProductStatus, example: 'ACTIVE' }) status: ProductStatus;
}

/** Formato anterior (solo con `view=full`, temporal). */
export class ProductListItemDto extends OmitType(ProductEntity, ['deletedAt'] as const) {
  @ApiProperty({ type: () => SellerNameDto }) seller: SellerNameDto;
  @ApiProperty({ type: () => SubcategoryWithCategoryDto }) subcategory: SubcategoryWithCategoryDto;
  @ApiProperty({ type: () => [OfferEntity], description: 'Oferta activa vigente: array de 0 o 1 elemento' }) offers: OfferEntity[];
}

export class ProductSearchResponseDto {
  @ApiProperty({ type: () => [ProductCardDto], description: 'Tarjetas (con `view=full`: productos completos, formato anterior)' }) data: ProductCardDto[];
  @ApiProperty({ example: 120, description: 'Total de resultados que cumplen los filtros (estimado si responde MeiliSearch)' }) total: number;
  @ApiProperty({ example: 1, description: 'Eco del page pedido (1 por defecto; no tiene significado cuando se usa cursor)' }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
  @ApiProperty({ type: String, nullable: true, example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70', description: 'Mandarlo como `cursor` para la página siguiente (null = no hay más)' }) nextCursor: string | null;
  @ApiProperty({ enum: ['meilisearch', 'postgres'], example: 'postgres', description: 'Quién resolvió la consulta (diagnóstico)' }) searchEngine: string;
}

class ProductDetailSellerDto extends SellerRatingFieldsDto {
  @ApiProperty() hasWhatsapp: boolean;
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
}

export class ProductDetailDto extends OmitType(ProductEntity, ['deletedAt', 'stockReserved'] as const) {
  @ApiProperty({type:BusinessSummary,nullable:true}) business:BusinessSummary|null;
  @ApiProperty({ type: () => ProductDetailSellerDto }) seller: ProductDetailSellerDto;
  @ApiProperty({ type: () => PublicSubcategoryWithCategoryDto }) subcategory: PublicSubcategoryWithCategoryDto;
  @ApiProperty({ type: () => [OfferEntity], description: 'Oferta activa vigente: array de 0 o 1 elemento' }) offers: OfferEntity[];
  @ApiProperty({ type: [String], example: ['S', 'M', 'L'], description: 'Tallas que se pueden elegir (vacío = no se vende por talla)' }) sizes: string[];
  @ApiProperty({ example: true, description: 'false = no mostrar «Comprar ahora»/«Agregar al carrito» (sin stock o la tienda llegó al límite de ventas de su plan este mes)' }) purchasable: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['STORE_SALES_LIMIT', 'OUT_OF_STOCK'], example: null }) unavailableReason: 'STORE_SALES_LIMIT' | 'OUT_OF_STOCK' | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Texto para mostrar, p. ej. «La tienda Bijou Plus llegó a su límite de ventas de este mes…»' }) unavailableMessage: string | null;
}

export class ReindexResponseDto {
  @ApiProperty({ example: 'Se reindexaron 1169 productos en MeiliSearch' }) message: string;
  @ApiProperty({ enum: ['meilisearch', 'postgres'], example: 'meilisearch' }) searchEngine: string;
  @ApiProperty({ type: Number, nullable: true, example: 1169, description: 'null si MeiliSearch está deshabilitado' }) indexed: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 2300 }) tookMs: number | null;
  @ApiProperty({ example: true, description: 'Se limpió la caché del catálogo (categorías, listados, portada, tiendas)' }) cacheCleared: boolean;
  @ApiProperty({ type: Object, example: { enabled: true, up: true, documents: 1169, expected: 1169, isIndexing: false, inSync: true, reindexing: false } }) index: Record<string, any>;
}

export class ProductWithSubcategoryDto extends ProductEntity {
  @ApiProperty({ type: () => SubcategoryEntity }) subcategory: SubcategoryEntity;
}

/** Producto como lo ve su dueño al crearlo/editarlo: con el valor de compra y la ganancia por unidad. */
export class OwnerProductDto extends ProductWithSubcategoryDto {
  @ApiProperty({ type: String, nullable: true, example: '4200', description: 'Valor de compra / capital por unidad (solo el dueño). null = sin cargar' }) costPrice: string | null;
  @ApiProperty({ type: String, nullable: true, example: '5', description: '% de comisión del plan actual de la tienda' }) commissionPercentage: string | null;
  @ApiProperty({ type: String, example: '5225.48', description: 'Lo que recibe la tienda por unidad al precio de lista: price − comisión' }) unitNet: string;
  @ApiProperty({ type: String, nullable: true, example: '1025.48', description: 'Ganancia por unidad: unitNet − costPrice (negativa = vende a pérdida; null sin costo)' }) unitProfit: string | null;
  @ApiProperty({ type: String, nullable: true, example: '18.64', description: 'unitProfit / price × 100' }) marginPercent: string | null;
}

// ───────────────────────────── Tiendas ─────────────────────────────

export class TopRatedStoreDto {
  @ApiProperty({ type: () => [IdNameDto] }) categories: IdNameDto[];
  @ApiProperty({ type: String, nullable: true, example: null }) bannerUrl: string | null;
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ example: UUID }) sellerId: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ example: 4.7, description: 'Promedio de rating (number)' }) averageRating: number;
  @ApiProperty({ example: 12, description: 'Reseñas visibles' }) totalReviews: number;
}

export class BankDetailsUpdatedDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Banco Nacional de Bolivia' }) bankName: string;
  @ApiProperty({ example: 'a1b2c3...', description: 'Valor cifrado (no legible). Para mostrar, usar GET /stores/bank-details' }) bankAccount: string;
}

export class BankDetailsMaskedDto {
  @ApiProperty({ type: String, nullable: true, example: 'Banco Nacional de Bolivia' }) bankName: string | null;
  @ApiProperty({ type: String, nullable: true, example: '****4321' }) bankAccount: string | null;
  @ApiProperty({ type: String, nullable: true, example: '****1001' }) bankCode: string | null;
  @ApiProperty({ type: String, nullable: true, example: '****4321' }) accountNumber: string | null;
}

export class QrDataDto {
  @ApiProperty({ example: 'iVBORw0KGgoAAAANSUhEUgAA...', description: 'Imagen PNG del QR en base64 (puede venir sin prefijo data:)' }) qrImageBase64: string;
  @ApiProperty({ example: '2026-09-30T14:15:00.000Z', description: 'Vencimiento del QR (15 min)' }) expirationDate: string;
  // La pasarela puede incluir campos adicionales; se reenvían tal cual.
}

// ───────────────────────────── Storage ─────────────────────────────

export class UploadResponseDto {
  @ApiProperty({ example: 'http://localhost:3003/uploads/products/uuid.webp' }) url: string;
}
export class UploadMultipleResponseDto {
  @ApiProperty({ type: [String], example: ['http://localhost:3003/uploads/products/a.webp', 'http://localhost:3003/uploads/products/b.webp'] }) urls: string[];
}

// ───────────────────────────── Carrito ─────────────────────────────

class SellerPlanLimitDto {
  @ApiProperty({ example: 'PARTICULAR' }) code: string;
  @ApiProperty({ example: 'Particular' }) name: string;
  @ApiProperty({ type: Number, nullable: true, example: 10 }) salesLimitPerPeriod: number | null;
}
/** Datos públicos del vendedor dentro del carrito (sin KYC ni banco). */
export class PublicSellerDto {
  @ApiProperty({ example: UUID, description: 'sellerId' }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
}
class SellerWithPlanDto extends PublicSellerDto {
  @ApiProperty({ type: () => SellerPlanLimitDto }) plan: SellerPlanLimitDto;
}
class CartProductDto extends ProductEntity {
  @ApiProperty({ type: () => SellerWithPlanDto }) seller: SellerWithPlanDto;
}
class CartItemDetailDto extends CartItemEntity {
  @ApiProperty({ type: () => CartProductDto }) product: CartProductDto;
}
export class CartDetailDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID, description: 'BuyerProfile.id' }) buyerId: string;
  @ApiProperty({ type: () => [CartItemDetailDto] }) items: CartItemDetailDto[];
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ example: DATE }) updatedAt: string;
}

export class OrderWithQrDto {
  @ApiProperty({ enum: FulfillmentMode }) fulfillmentMode: FulfillmentMode;
  @ApiProperty({ type: () => PaymentIntentEntity, description: 'Un solo QR para todo el checkout (productos + envíos)' }) paymentIntent: PaymentIntentEntity;
  @ApiProperty({ type: () => QrDataDto }) qrData: QrDataDto;
  @ApiProperty({ type: () => [ShipmentEntity], description: 'Un envío por zona de reparto de origen de las tiendas' }) shipments: ShipmentEntity[];
  @ApiProperty({ type: () => [OrderTicketEntity], description: 'Una orden por producto' }) orders: OrderTicketEntity[];
}

export class CheckoutResponseDto extends OrderWithQrDto {
  @ApiProperty({ example: 'Checkout exitoso' }) message: string;
}

// ───────────────────────────── Órdenes ─────────────────────────────

class ProductTitleDto {
  @ApiProperty({ example: 'Samsung Galaxy S23' }) title: string;
  @ApiProperty({ type: [String], example: ['http://localhost:3003/uploads/products/uuid.webp'] }) imageUrls: string[];
}
class ProductTitlePriceDto extends ProductTitleDto {
  @ApiProperty({ type: String, example: '5500.5' }) price: string;
}
export class StoreMiniDto {
  @ApiProperty({ example: UUID, description: 'sellerId' }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
}
class PurchaseProductDto extends ProductTitlePriceDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ type: () => StoreMiniDto, description: 'Tienda que vende el producto' }) seller: StoreMiniDto;
}
class IntentSummaryDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: ['AWAITING_PAYMENT', 'PAID', 'EXPIRED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED'], example: 'PAID' }) status: string;
  @ApiProperty({ type: String, example: '200' }) itemsAmount: string;
  @ApiProperty({ type: String, example: '25' }) deliveryAmount: string;
  @ApiProperty({ type: String, example: '225' }) totalAmount: string;
  @ApiProperty({ example: '2026-09-30T14:15:00.000Z' }) qrExpiresAt: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: DATE }) paidAt: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
}
class ReviewMiniDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 5 }) rating: number;
}

export class PurchaseListItemDto extends OrderTicketEntity {
  @ApiProperty({ type: () => PurchaseProductDto }) product: PurchaseProductDto;
  @ApiProperty({ type: () => ShipmentEntity, nullable: true, description: 'Envío de plataforma con pickupRider / dropoffRider' }) shipment: ShipmentEntity | null;
  @ApiProperty({ type: () => IntentSummaryDto, description: 'Resumen del QR del checkout (para agrupar por compra)' }) paymentIntent: IntentSummaryDto;
  @ApiProperty({ type: () => ReviewMiniDto, nullable: true, description: 'Mi reseña de esta orden, si ya la dejé' }) review: ReviewMiniDto | null;
}
export class PurchaseListResponseDto {
  @ApiProperty({ type: () => [PurchaseListItemDto] }) data: PurchaseListItemDto[];
  @ApiProperty({ example: 42 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}

class SaleProductDto extends ProductTitleDto {
  @ApiProperty({ example: UUID }) id: string;
}
class SaleBuyerDto {
  @ApiProperty({ example: UUID, description: 'buyerId' }) id: string;
  @ApiProperty({ example: 'Daniela Rojas' }) displayName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) profilePictureUrl: string | null;
}
class UserNameDto {
  @ApiProperty({ example: UUID, description: 'User.id' }) id: string;
  @ApiProperty({ example: 'Lucía Quispe' }) displayName: string;
}
class SaleShipmentDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: DeliveryStatus, example: 'AWAITING_STORE' }) status: DeliveryStatus;
  @ApiProperty({ example: false }) isIntercity: boolean;
  @ApiProperty({ enum: DeliveryType, example: 'PRIORITY', description: 'PRIORITY = delivery prioritario: prepararlo primero' }) deliveryType: DeliveryType;
  @ApiProperty({ example: 'La Paz' }) destCity: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) destDepartment: BolivianDepartment;
  @ApiProperty({ type: String, nullable: true }) pickupDeliveryId: string | null;
  @ApiProperty({ type: () => RiderContactDto, nullable: true, description: 'Repartidor que recoge en la tienda' }) pickupRider: RiderContactDto | null;
  @ApiProperty({ example: DATE }) createdAt: string;
}
export class SaleListItemDto extends OrderTicketEntity {
  @ApiProperty({ type: () => SaleProductDto }) product: SaleProductDto;
  @ApiProperty({ type: () => SaleBuyerDto, description: 'A quién se le vendió (nombre visible, sin datos de contacto)' }) buyer: SaleBuyerDto;
  @ApiProperty({ type: () => UserNameDto, nullable: true, description: 'Quién marcó la orden lista (dueño o encargado)' }) readyBy: UserNameDto | null;
  @ApiProperty({ type: String, example: '190', description: 'Lo que recibe la tienda: totalAmount − comisión (Decimal como string)' }) netAmount: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: '60', description: 'SOLO DUEÑO. Valor de compra por unidad al momento de la venta (null = el producto no tenía costo)' }) unitCost?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '120', description: 'SOLO DUEÑO. unitCost × quantity' }) costAmount?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '70', description: 'SOLO DUEÑO. Ganancia real: netAmount − costAmount (null sin costo)' }) profit?: string | null;
  @ApiProperty({ type: () => SaleShipmentDto }) shipment: SaleShipmentDto;
  @ApiProperty({ type: Date, nullable: true, description: 'Cuándo se cobró el QR. null = nunca se pagó (solo con ?includeUnpaid=true)' }) paidAt: Date | null;
  @ApiProperty({ enum: ['AWAITING_PAYMENT', 'PAID', 'EXPIRED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED'], example: 'PAID', description: 'Estado del QR del checkout' }) intentStatus: string;
}
class SalesSummaryCountsDto {
  @ApiProperty({ example: 3 }) inEscrow: number;
  @ApiProperty({ example: 0 }) processingPayout: number;
  @ApiProperty({ example: 12 }) released: number;
  @ApiProperty({ example: 1 }) disputed: number;
  @ApiProperty({ example: 0 }) refunded: number;
  @ApiProperty({ example: 16 }) total: number;
}
export class SalesSummaryDto {
  @ApiProperty({ example: 'BOB' }) currency: string;
  @ApiProperty({ example: '714.20', description: 'Neto cobrado y retenido (HELD_IN_ESCROW)' }) inEscrow: string;
  @ApiProperty({ example: '0.00', description: 'Neto con payout pedido al banco (PROCESSING_PAYOUT)' }) processingPayout: string;
  @ApiProperty({ example: '725.20', description: 'Neto ya transferido (RELEASED_TO_SELLER)' }) released: string;
  @ApiProperty({ example: '179.80', description: 'Neto retenido por disputa (DISPUTED)' }) disputed: string;
  @ApiProperty({ example: '0.00', description: 'Cobrado y devuelto al comprador (REFUNDED después de pagar)' }) refunded: string;
  @ApiProperty({ type: () => SalesSummaryCountsDto }) counts: SalesSummaryCountsDto;
}
export class SalesListResponseDto {
  @ApiProperty({ type: () => [SaleListItemDto] }) data: SaleListItemDto[];
  @ApiProperty({ example: 42 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
  @ApiProperty({ type: () => SalesSummaryDto, nullable: true, description: 'Totales de TODAS las ventas cobradas (no solo de esta página). null si no se pudo calcular' }) summary: SalesSummaryDto | null;
}

class OrderProductDto extends ProductEntity {
  @ApiProperty({ type: () => PublicSellerDto }) seller: PublicSellerDto;
}
class ContactDto {
  @ApiProperty({ example: 'Daniela Rojas' }) displayName: string;
  @ApiProperty({ example: 'user@market.com' }) email: string;
  @ApiProperty({ example: '+59177777777' }) phone: string;
}
class ContactWithPhotoDto extends ContactDto {
  @ApiProperty({ type: String, nullable: true, example: null }) profilePictureUrl: string | null;
}
class OrderBuyerDto {
  @ApiProperty({ example: UUID, description: 'buyerId' }) id: string;
  @ApiProperty({ example: UUID }) userId: string;
  @ApiProperty({ type: () => ContactWithPhotoDto, description: 'Contacto para coordinar la entrega' }) user: ContactWithPhotoDto;
}
export class OrderDetailDto extends OrderTicketEntity {
  @ApiProperty({ type: () => OrderProductDto }) product: OrderProductDto;
  @ApiProperty({ type: () => OrderBuyerDto }) buyer: OrderBuyerDto;
  @ApiProperty({ type: () => ShipmentEntity, nullable: true, description: 'Envío de plataforma con pickupRider / dropoffRider ({ id, displayName, phone, vehicleType, licensePlate })' }) shipment: ShipmentEntity | null;
  @ApiProperty({ type: () => PaymentIntentEntity, description: 'qrCodeUrl solo para el comprador' }) paymentIntent: PaymentIntentEntity;
  @ApiProperty({ type: () => UserNameDto, nullable: true, description: 'Quién marcó la orden lista' }) readyBy: UserNameDto | null;
}

export class WebhookAckDto {
  @ApiProperty({ example: true }) received: boolean;
}

export class DisputeResponseDto {
  @ApiProperty({ example: UUID }) orderId: string;
  @ApiProperty({ enum: PaymentStatus, example: 'DISPUTED' }) status: PaymentStatus;
  @ApiProperty({ example: UUID, description: 'Id del SupportTicket creado' }) ticketId: string;
}

class OrderAmountDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ type: String, example: '11001' }) totalAmount: string;
}
export class PayoutLogDto extends PaymentLogEntity {
  @ApiProperty({ type: () => OrderAmountDto }) order: OrderAmountDto;
}

// ───────────────────────────── Chat ─────────────────────────────

class ProfilePictureDto {
  @ApiProperty({ example: 'Daniela Rojas', description: 'Nombre visible' }) displayName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) profilePictureUrl: string | null;
}
class ChatParticipantDto {
  @ApiProperty({ example: UUID, format: 'uuid', description: 'User.id de la cuenta participante' }) userId: string;
}
class ChatBuyerDto extends ChatParticipantDto {
  @ApiProperty({ type: () => ProfilePictureDto }) user: ProfilePictureDto;
}
class ChatLastMessageDto {
  @ApiProperty({ example: 'Hola, ¿sigue disponible?' }) content: string;
  @ApiProperty({ enum: ['BUYER', 'SELLER', 'STAFF', 'AUTO_REPLY', 'SYSTEM', 'LOCATION', 'SALE_OFFER', 'PAYMENT_QR', 'PAYMENT_PROOF'], example: 'BUYER' }) kind: string;
  @ApiProperty({ type: Object, nullable: true, description: 'Para PAYMENT_QR contiene imageUrl y expiresAt (ISO 8601). Para PAYMENT_PROOF contiene imageUrl' }) meta: Record<string, unknown> | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: String, nullable: true, example: UUID, description: 'User.id del remitente' }) senderId: string | null;
}
class ChatSellerDto extends ChatParticipantDto {
  @ApiProperty({ example: UUID, description: 'sellerId' }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
}
class ChatStaffDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'encargado@tienda.com' }) email: string;
  @ApiProperty({ example: 'Lucía Quispe' }) displayName: string;
}
class ChatProductDto extends ProductTitleDto {
  @ApiProperty({ example: UUID }) id: string;
}
export class ChatSessionListItemDto extends ChatSessionEntity {
  @ApiProperty() archived: boolean;
  @ApiProperty({ type: () => ChatProductDto }) product: ChatProductDto;
  @ApiProperty({ type: () => ChatBuyerDto, description: 'Cuenta del comprador, nombre visible y foto' }) buyer: ChatBuyerDto;
  @ApiProperty({ type: () => ChatSellerDto }) seller: ChatSellerDto;
  @ApiProperty({ type: () => ChatStaffDto, nullable: true, description: 'Encargado que atiende la conversación' }) assignedStaff: ChatStaffDto | null;
  @ApiProperty({ type: () => ChatLastMessageDto, nullable: true, description: 'Último mensaje (null si no hay mensajes)' }) lastMessage: ChatLastMessageDto | null;
  @ApiProperty({
    example: 2,
    description:
      'Mensajes no leídos por mí en esta conversación: como comprador cuenta los de la tienda (SELLER/STAFF/AUTO_REPLY/SYSTEM); ' +
      'como tienda cuenta los del comprador. Se pone en 0 con POST /chat/sessions/:id/read',
  })
  unreadCount: number;
  @ApiProperty({ enum: ['buyer', 'seller'], example: 'seller', description: 'Cómo participo yo en esta conversación' }) myRole: string;
}

export class ChatSessionDetailDto extends ChatSessionEntity {
  @ApiProperty() canReview:boolean;
  @ApiProperty({type:String,nullable:true}) reviewId:string|null;
  @ApiProperty({ type: () => ChatAvatarBuyerDto }) buyer: ChatAvatarBuyerDto;
  @ApiProperty({ type: () => ChatAvatarSellerDto }) seller: ChatAvatarSellerDto;
}

export class ChatUnreadSummaryDto {
  @ApiProperty({ example: 3, description: 'Conversaciones con al menos un mensaje no leído' }) conversations: number;
  @ApiProperty({ example: 7, description: 'Total de mensajes no leídos' }) messages: number;
}

export class ChatReadResponseDto {
  @ApiProperty({ example: UUID }) chatSessionId: string;
  @ApiProperty({ example: DATE }) readAt: string;
  @ApiProperty({ example: 0 }) unreadCount: number;
}

export class ChatSessionCountsDto {
  @ApiProperty({ example: 4 }) CONSULTA_NUEVA: number;
  @ApiProperty({ example: 2 }) POR_CONCRETAR: number;
  @ApiProperty({ example: 7 }) VENTA_CONCLUIDA: number;
  @ApiProperty({ example: 0 }) CERRADO_DISPUTA: number;
}

// ───────────────────────────── Reseñas ─────────────────────────────

export class PublicReviewDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 5 }) rating: number;
  @ApiProperty({ type: String, nullable: true, example: 'Excelente' }) comment: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: String, nullable: true, example: null }) sellerReply: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: null }) sellerRepliedAt: string | null;
  @ApiProperty({ type: () => ChatBuyerDto, description: 'Datos públicos del autor (nombre visible y foto)' }) buyer: ChatBuyerDto;
}

export class ReviewListResponseDto {
  @ApiProperty({ type: () => [PublicReviewDto] }) items: PublicReviewDto[];
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20, description: 'Límite efectivo aplicado (1–50)' }) limit: number;
  @ApiProperty({ example: 4.5, description: 'Promedio (number); 0 si no hay reseñas' }) averageRating: number;
  @ApiProperty({ example: 10 }) totalReviews: number;
}

// ───────────────────────────── Notificaciones ─────────────────────────────

export class NotificationPageDto {
  @ApiProperty({ type: () => [NotificationEntity] }) items: NotificationEntity[];
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
  @ApiProperty({ example: 3 }) total: number;
}

// ───────────────────────────── Soporte / Admin ─────────────────────────────

export class AdminStatsDto {
  @ApiProperty({ example: 152 }) totalUsers: number;
  @ApiProperty({ example: 87 }) totalOrders: number;
  @ApiProperty({ type: String, example: '45230.5', description: 'Suma de órdenes HELD_IN_ESCROW (Decimal como string; "0" si no hay ninguna)' })
  fundsInEscrow: string;
  @ApiProperty({ example: 1, description: 'Tiendas con KYC por revisar (PENDING + MANUAL_REVIEW). Mismo criterio que GET /admin/kyc-pending' }) kycPending: number;
  @ApiProperty({ example: 12, description: 'Verificaciones de identidad (rostro + CI) en MANUAL_REVIEW. Mismo criterio que GET /admin/identity/verifications' }) identityInReview: number;
  @ApiProperty({ example: 3, description: 'Postulaciones de repartidor enviadas (SUBMITTED)' }) riderApplicationsPending: number;
  @ApiProperty({ example: 2, description: 'Envíos que están ahora en FAILED_DELIVERY (esperando reintento o devolución)' }) failedDeliveries: number;
  @ApiProperty({ example: 4, description: 'Tickets de pedido abiertos (OPEN + IN_PROGRESS)' }) openDisputes: number;
  @ApiProperty({ example: 1, description: 'Órdenes retenidas con el pago a la tienda fallido (reintentar desde GET /admin/orders?payoutFailed=true)' }) payoutsFailed: number;
}

class AdminUserSellerDto {
  @ApiProperty({ example: UUID, description: 'sellerId' }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ enum: KycStatus, example: 'PENDING' }) kycStatus: KycStatus;
}
class AdminUserVerificationDto {
  @ApiProperty({ nullable: true, example: 'APPROVED', enum: ['PENDING', 'PROCESSING', 'MANUAL_REVIEW', 'APPROVED', 'REJECTED'], description: 'Última verificación de identidad (rostro + CI). null = nunca la inició' })
  identity: string | null;
  @ApiProperty({ nullable: true, example: null, description: 'KYC de la tienda (solo vendedores)' }) seller: string | null;
  @ApiProperty({ nullable: true, example: 'VERIFIED', enum: ['VERIFIED', 'UNVERIFIED'], description: 'Habilitación del repartidor: es la que decide si puede tomar envíos (solo repartidores)' })
  rider: string | null;
  @ApiProperty({ nullable: true, example: true, description: 'Repartidor verificado y activo (puede tomar envíos). null si no es repartidor' })
  canDeliver: boolean | null;
  @ApiProperty({ enum: ['rider', 'seller', 'identity'], example: 'rider', description: 'Qué verificación decide la insignia de la fila: repartidor → rider, tienda → seller, resto → identity' })
  primary: 'rider' | 'seller' | 'identity';
  @ApiProperty({ enum: ['Verificado', 'En revisión', 'Rechazado', 'Sin verificar'], example: 'Verificado', description: 'Texto listo para la insignia (usar este en lugar de calcularlo con identity)' })
  label: string;
}

export class AdminUserListItemDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'user@market.com' }) email: string;
  @ApiProperty({ example: 'Daniela Rojas' }) displayName: string;
  @ApiProperty({ type: () => AdminUserSellerDto, nullable: true, description: 'Solo vendedores' }) sellerProfile: AdminUserSellerDto | null;
  @ApiProperty({ example: '+59177777777' }) phone: string;
  @ApiProperty({ enum: Role, isArray: true, example: ['BUYER'] }) roles: Role[];
  @ApiProperty({ enum: AccountStatus, example: 'ACTIVE' }) status: AccountStatus;
  @ApiProperty({ example: 0 }) strikes: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) suspendedUntil: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: () => AdminUserVerificationDto }) verification: AdminUserVerificationDto;
}

class UserEmailDto {
  @ApiProperty({ example: 'vendedor@market.com' }) email: string;
}
export class PendingKycItemDto extends SellerProfileEntity {
  @ApiProperty({ type: () => UserEmailDto }) user: UserEmailDto;
}

// ───────────────────────────── Health ─────────────────────────────

class HealthIndicatorDto {
  @ApiProperty({ example: 'up' }) status: string;
}
class MeiliHealthDto {
  @ApiProperty({ example: 'up', enum: ['up', 'degraded'], description: 'degraded = caído, vacío o desincronizado (la búsqueda usa Postgres)' }) status: string;
  @ApiProperty({ example: true, description: 'USE_MEILISEARCH=true' }) enabled: boolean;
  @ApiPropertyOptional({ example: true }) reachable?: boolean;
  @ApiPropertyOptional({ example: 1169, description: 'Documentos en el índice' }) documents?: number;
  @ApiPropertyOptional({ example: 1169, description: 'Productos ACTIVE en Postgres' }) activeProducts?: number;
  @ApiPropertyOptional({ example: true }) inSync?: boolean;
  @ApiPropertyOptional({ example: false }) isIndexing?: boolean;
  @ApiPropertyOptional({ example: false }) reindexing?: boolean;
  @ApiProperty({ enum: ['meilisearch', 'postgres'], example: 'meilisearch', description: 'Quién resuelve hoy las búsquedas con `q`' }) searchEngine: string;
  @ApiPropertyOptional({ example: null }) message?: string;
}
class HealthDetailsDto {
  @ApiPropertyOptional({ type: () => HealthIndicatorDto }) database?: HealthIndicatorDto;
  @ApiPropertyOptional({ type: () => HealthIndicatorDto }) redis?: HealthIndicatorDto;
  @ApiPropertyOptional({ type: () => MeiliHealthDto }) meilisearch?: MeiliHealthDto;
}
export class HealthResponseDto {
  @ApiProperty({ example: 'ok', enum: ['ok', 'degraded', 'error'] }) status: string;
  @ApiProperty({ type: () => HealthDetailsDto }) info: HealthDetailsDto;
  @ApiProperty({ type: () => HealthDetailsDto }) error: HealthDetailsDto;
  @ApiProperty({ type: () => HealthDetailsDto }) details: HealthDetailsDto;
}


// ───────────────────────────── Perfil propio (/users/me) ─────────────────────────────

class MeBuyerProfileDto {
  @ApiProperty({ example: UUID, description: 'buyerId' }) id: string;
  @ApiProperty({ enum: BuyerTier, example: 'FRECUENTE' }) tierLevel: BuyerTier;
  @ApiProperty({ type: String, example: '0' }) monthlySpentAmount: string;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: null }) preferredDepartment: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: null }) preferredCity: string | null;
}
class IdNameDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Electrónica' }) name: string;
}
export class PublicSubscriptionPlanDto extends SubscriptionPlanEntity {
  @ApiProperty({ type: () => [PlanBenefitDto], description: 'Beneficios listos para mostrar' }) benefits: PlanBenefitDto[];
}

/** Condiciones vigentes de la tienda (plan + suscripción). */
export class SellerTermsDto {
  @ApiProperty({ example: UUID }) planId: string;
  @ApiProperty({ example: 'PRO' }) planCode: string;
  @ApiProperty({ example: 'Tienda Pro' }) planName: string;
  @ApiProperty({ type: String, example: '3', description: 'Comisión % que se aplica a las ventas nuevas' }) commissionPercentage: string;
  @ApiProperty({ type: Number, nullable: true, example: 50 }) salesLimitPerPeriod: number | null;
  @ApiProperty({ type: Number, nullable: true, example: null }) activeProductsLimit: number | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Suscripción que fija la comisión (null = solo comisión)' }) subscriptionId: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['ACTIVE', 'GRACE'], example: 'ACTIVE' }) subscriptionStatus: string | null;
  @ApiProperty({ enum: ['NONE', 'MONTHLY', 'ANNUAL'], example: 'ANNUAL' }) billingPeriod: string;
}
class MePlanDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'PARTICULAR' }) code: string;
  @ApiProperty({ example: 'Particular' }) name: string;
  @ApiProperty({ type: Number, nullable: true, example: 10 }) salesLimitPerPeriod: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 20 }) activeProductsLimit: number | null;
  @ApiProperty({ example: false }) hasEarningsReport: boolean;
  @ApiProperty({ example: false }) hasLivesWithoutVerification: boolean;
  @ApiProperty({ type: Number, nullable: true, example: null }) featuredEverySales: number | null;
  @ApiProperty({ example: 7 }) featuredRewardDays: number;
  @ApiProperty({ type: () => [PlanBenefitDto], description: 'Beneficios del plan vigente' }) benefits: PlanBenefitDto[];
}
/** Ubicación de recojo (zona + pin) y respuesta automática (solo las ve la propia tienda). */
export class StorePrivateSettingsDto {
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Zona de recojo (GET /delivery-zones). Con el pin, obligatoria para vender' }) pickupZoneId: string | null;
  @ApiPropertyOptional({ type: () => DeliveryZoneViewEntity, nullable: true }) pickupZone?: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: String, nullable: true, example: 'Galería Central, planta baja' }) pickupReference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '70000000' }) pickupPhone: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Lun a Sáb 9:00–19:00' }) pickupHours: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-16.495700', description: 'Decimal como string' }) pickupLat: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-68.133600', description: 'Decimal como string' }) pickupLng: string | null;
  @ApiProperty({ example: true }) autoReplyEnabled: boolean;
  @ApiProperty({ type: String, nullable: true, example: '¡Hola! Gracias por escribir a {tienda}.' }) autoReplyTemplate: string | null;
}
class MeSellerProfileDto extends StorePrivateSettingsDto {
  @ApiProperty({ default: true }) showWhatsapp: boolean;
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ example: UUID, description: 'sellerId' }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) bannerUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: '«Sobre la tienda»' }) description: string | null;
  @ApiProperty({ example: true, description: 'Tiene zona de recojo + pin (checklist de onboarding). Sin esto sus productos no se pueden comprar' }) hasPickupLocation: boolean;
  @ApiProperty({ example: true, deprecated: true, description: 'OBSOLETO: alias de hasPickupLocation' }) hasPickupAddress: boolean;
  @ApiProperty({ example: 340 }) viewCount: number;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
  @ApiProperty({ enum: KycStatus, example: 'APPROVED' }) kycStatus: KycStatus;
  @ApiProperty({ example: 0 }) kycOcrFails: number;
  @ApiProperty({ type: String, nullable: true, example: 'Banco Nacional de Bolivia' }) bankName: string | null;
  @ApiProperty({ example: true, description: 'Si ya configuró la cuenta destino de los pagos' }) hasBankAccount: boolean;
  @ApiProperty({ example: false, description: 'Si se requiere una cuenta bancaria para publicar productos' }) bankAccountRequired: boolean;
  @ApiProperty({ type: () => IdNameDto, nullable: true }) storeCategory: IdNameDto | null;
  @ApiProperty({ type: () => IdNameDto, nullable: true }) storeSubcategory: IdNameDto | null;
  @ApiProperty({ type: () => MePlanDto }) plan: MePlanDto;
  @ApiProperty({ type: () => SellerTermsDto, nullable: true }) planTerms: SellerTermsDto | null;
}
class MeStaffMembershipDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: UUID, description: 'Tienda que atiende (sellerId)' }) sellerId: string;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: false }) canPrepareOrders: boolean;
}
export class MeResponseDto {
  @ApiProperty({ example: false, description: 'Última decisión sobre el uso publicitario de imagen' })
  imageUseConsent: boolean;

  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'user@market.com' }) email: string;
  @ApiProperty({ example: 'Daniela Rojas', description: 'Nombre visible; editable con PATCH /users/me' }) displayName: string;
  @ApiProperty({ example: '+59177777777' }) phone: string;
  @ApiProperty({ enum: Role, isArray: true, example: ['BUYER', 'SELLER'] }) roles: Role[];
  @ApiProperty({ enum: AccountStatus, example: 'ACTIVE' }) status: AccountStatus;
  @ApiProperty({ type: String, nullable: true, example: null }) profilePictureUrl: string | null;
  @ApiProperty({ example: 0, description: 'Infracciones del chat (3 = baneo)' }) strikes: number;
  @ApiProperty({ example: false }) isTwoFactorEnabled: boolean;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: () => MeBuyerProfileDto, nullable: true }) buyerProfile: MeBuyerProfileDto | null;
  @ApiProperty({ type: () => MeSellerProfileDto, nullable: true }) sellerProfile: MeSellerProfileDto | null;
  @ApiProperty({ type: () => DeliveryProfileEntity, nullable: true, description: 'Solo repartidores' }) deliveryProfile: DeliveryProfileEntity | null;
  @ApiProperty({ type: () => MeStaffMembershipDto, nullable: true, description: 'Solo encargados de tienda' }) staffMembership: MeStaffMembershipDto | null;
}

// ───────────────────────────── Tiendas públicas ─────────────────────────────

class StoreBaseDto {
  @ApiProperty({ type: () => [IdNameDto] }) categories: IdNameDto[];
  @ApiProperty({ example: UUID, description: 'sellerId' }) id: string;
  @ApiProperty({ example: 'Tienda Don Pepe' }) storeName: string;
  @ApiProperty({ type: String, nullable: true, example: null }) logoUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) bannerUrl: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Ropa urbana importada.', description: '«Sobre la tienda» (null = ocultar la sección)' }) description: string | null;
  @ApiProperty({ enum: BolivianDepartment, nullable: true, example: 'LA_PAZ' }) department: BolivianDepartment | null;
  @ApiProperty({ type: String, nullable: true, example: 'La Paz' }) city: string | null;
  @ApiProperty({ example: DATE }) createdAt: string;
  @ApiProperty({ type: () => IdNameDto, nullable: true }) storeCategory: IdNameDto | null;
  @ApiProperty({ type: () => IdNameDto, nullable: true }) storeSubcategory: IdNameDto | null;
}

/** Perfil propio de la tienda (PATCH /stores/profile): incluye recojo y respuesta automática. */
export class StoreProfileDto extends StoreBaseDto {
  @ApiProperty({ default: true }) showWhatsapp: boolean;
  @ApiProperty({type:Number,nullable:true}) publicLat:number|null;
  @ApiProperty({type:Number,nullable:true}) publicLng:number|null;
  @ApiProperty({type:String,nullable:true}) publicAddress:string|null;
  @ApiProperty() showOnMap:boolean;
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ enum: KycStatus, example: 'APPROVED' }) kycStatus: KycStatus;
  @ApiProperty({ example: 340 }) viewCount: number;
  @ApiProperty({ type: String, nullable: true, example: null, description: 'Zona de recojo (GET /delivery-zones). Con el pin, obligatoria para vender' }) pickupZoneId: string | null;
  @ApiPropertyOptional({ type: () => DeliveryZoneViewEntity, nullable: true }) pickupZone?: DeliveryZoneViewEntity | null;
  @ApiProperty({ type: String, nullable: true, example: null }) pickupReference: string | null;
  @ApiProperty({ type: String, nullable: true, example: '70000000' }) pickupPhone: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Lun a Sáb 9:00–19:00' }) pickupHours: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-16.495700', description: 'Decimal como string' }) pickupLat: string | null;
  @ApiProperty({ type: String, nullable: true, example: '-68.133600', description: 'Decimal como string' }) pickupLng: string | null;
  @ApiProperty({ example: true }) autoReplyEnabled: boolean;
  @ApiProperty({ type: String, nullable: true, example: null }) autoReplyTemplate: string | null;
}

export class StoreFollowStatusDto {
  @ApiPropertyOptional() notifyLives?:boolean;
  @ApiProperty({ example: true }) isFollowing: boolean;
  @ApiProperty({ example: 123 }) followersCount: number;
}

export class PublicStoreDto extends StoreBaseDto {
  @ApiProperty() hasWhatsapp: boolean;
  @ApiProperty() showOnMap: boolean;
  @ApiProperty({ type: Number, nullable: true }) publicLat: number | null;
  @ApiProperty({ type: Number, nullable: true }) publicLng: number | null;
  @ApiProperty({ type: String, nullable: true }) publicAddress: string | null;
  @ApiProperty({type:[PublicBusiness]}) businesses:PublicBusiness[];
  @ApiProperty() productsCount:number;
  @ApiProperty() videosCount:number;
  @ApiProperty({ example: UUID, format: 'uuid', description: 'User.id del dueño de la tienda' }) userId: string;
  @ApiProperty({ example: 123 }) followersCount: number;
  @ApiProperty({ example: true, description: 'KYC aprobado (identidad verificada)' }) isVerified: boolean;
  @ApiProperty({ example: 4.6 }) averageRating: number;
  @ApiProperty({ example: 25 }) totalReviews: number;
  @ApiProperty({ example: 14 }) activeProducts: number;
  @ApiProperty({ example: 340, description: 'Vistas acumuladas de la tienda' }) viewCount: number;
}

export class StoreWhatsappDto {
  @ApiProperty({ example: '59177777777', pattern: '^\\d+$' }) phone: string;
  @ApiProperty({ example: 'https://wa.me/59177777777' }) url: string;
}

// ───────────────────────────── Mis productos ─────────────────────────────

class OwnProductDto extends ProductEntity {
  @ApiProperty({ type: () => SubcategoryWithCategoryDto }) subcategory: SubcategoryWithCategoryDto;
  @ApiProperty({ type: () => [OfferEntity], description: 'Oferta ACTIVE (0 o 1)' }) offers: OfferEntity[];
  @ApiProperty({ type: String, nullable: true, example: '4200', description: 'Valor de compra / capital por unidad (solo el dueño). null = sin cargar' }) costPrice: string | null;
  @ApiProperty({ type: String, nullable: true, example: '5', description: '% de comisión del plan actual de la tienda' }) commissionPercentage: string | null;
  @ApiProperty({ type: String, example: '5225.48', description: 'Lo que recibe la tienda por unidad al precio de lista: price − comisión' }) unitNet: string;
  @ApiProperty({ type: String, nullable: true, example: '1025.48', description: 'Ganancia por unidad: unitNet − costPrice (negativa = vende a pérdida; null sin costo)' }) unitProfit: string | null;
  @ApiProperty({ type: String, nullable: true, example: '18.64', description: 'unitProfit / price × 100' }) marginPercent: string | null;
}
export class MyProductsResponseDto {
  @ApiProperty({ type: () => [OwnProductDto] }) data: OwnProductDto[];
  @ApiProperty({ example: 12 }) total: number;
  @ApiProperty({ example: 1 }) page: number;
  @ApiProperty({ example: 20 }) limit: number;
}

// ───────────────────────────── Ingresos y ganancia (dueño) ─────────────────────────────

export class EarningsTotalsDto {
  @ApiProperty({ example: 42, description: 'Ventas (órdenes) pagadas en el rango' }) orders: number;
  @ApiProperty({ example: 57, description: 'Unidades vendidas' }) units: number;
  @ApiProperty({ type: String, example: '8400', description: 'Ventas brutas: suma de totalAmount (productos, con ofertas aplicadas; sin delivery)' }) grossSales: string;
  @ApiProperty({ type: String, example: '420', description: 'Comisión de la plataforma (grossSales − netAmount)' }) commission: string;
  @ApiProperty({ type: String, example: '7980', description: 'Ingreso neto de la tienda (después de la comisión)' }) netAmount: string;
  @ApiProperty({ type: String, example: '5100', description: 'Inversión / valor de compra de lo vendido (solo ventas con costo cargado)' }) costAmount: string;
  @ApiProperty({ type: String, nullable: true, example: '2690', description: 'Ganancia real = neto − inversión, sobre las ventas con costo cargado. null si ninguna tiene costo' }) profit: string | null;
  @ApiProperty({ type: String, nullable: true, example: '34.53', description: 'profit / neto de las ventas con costo × 100' }) marginPercent: string | null;
  @ApiProperty({ example: 3, description: 'Ventas sin valor de compra (no entran en profit): cargar costPrice en el producto' }) ordersWithoutCost: number;
  @ApiProperty({ type: String, example: '190', description: 'Ingreso neto de esas ventas sin costo' }) netWithoutCost: string;
}
class EarningsByStatusDto {
  @ApiProperty({ type: () => EarningsTotalsDto, description: 'Ya liberado a la tienda (RELEASED_TO_SELLER)' }) released: EarningsTotalsDto;
  @ApiProperty({ type: () => EarningsTotalsDto, description: 'Retenido en escrow o en proceso de pago (HELD_IN_ESCROW, PROCESSING_PAYOUT)' }) held: EarningsTotalsDto;
  @ApiProperty({ type: () => EarningsTotalsDto, description: 'En disputa (DISPUTED)' }) disputed: EarningsTotalsDto;
}
class EarningsSeriesItemDto extends EarningsTotalsDto {
  @ApiProperty({ example: '2026-10-05', description: 'Día YYYY-MM-DD o mes YYYY-MM (hora de Bolivia, por fecha de pago)' }) period: string;
}
class EarningsProductDto extends EarningsTotalsDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Samsung Galaxy S23' }) title: string;
  @ApiProperty({ type: String, nullable: true, example: null }) imageUrl: string | null;
}
export class EarningsResponseDto {
  @ApiProperty({ example: '2026-10-01T04:00:00.000Z' }) from: string;
  @ApiProperty({ example: '2026-11-01T03:59:59.999Z' }) to: string;
  @ApiProperty({ enum: ['day', 'month'], example: 'day' }) groupBy: 'day' | 'month';
  @ApiProperty({ example: 'America/La_Paz' }) timezone: string;
  @ApiProperty({ example: 'BOB' }) currency: string;
  @ApiProperty({ type: () => EarningsTotalsDto }) totals: EarningsTotalsDto;
  @ApiProperty({ type: () => EarningsByStatusDto }) byStatus: EarningsByStatusDto;
  @ApiProperty({ type: () => [EarningsSeriesItemDto], description: 'Solo los períodos con ventas, en orden' }) series: EarningsSeriesItemDto[];
  @ApiProperty({ type: () => [EarningsProductDto], description: 'Top 10 por ganancia (los sin costo al final, por ingreso neto)' }) topProducts: EarningsProductDto[];
}

export class PaySaleOfferDto {
  @ApiProperty({ type: OrderTicketEntity }) order: OrderTicketEntity;
  @ApiProperty({ type: PaymentIntentEntity }) paymentIntent: PaymentIntentEntity;
}

export class OpenChatSessionDto extends ChatSessionDetailDto {
  @ApiProperty() isNew: boolean;
  @ApiProperty({ type: MessageEntity, nullable: true }) autoReply: MessageEntity | null;
}
