import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import { GIFT_MAX_QUANTITY } from '../gift-split.util';

const UUID = '3f2c8a4e-7b1d-4c2a-9e8f-1a2b3c4d5e6f';

// ------------------------------------------------------------------ tienda

export class CreateLiveDto {
  @ApiProperty({ example: 'Nueva colección de invierno', minLength: 3, maxLength: 100 })
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  title: string;

  @ApiPropertyOptional({ example: 'Chamarras y poleras con 20% solo en el live', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/lives/portada.jpg', description: 'Portada (POST /storage/upload)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  coverUrl?: string;

  @ApiPropertyOptional({ example: UUID, description: 'Categoría principal (para recomendar el live)' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ type: [String], example: ['chamarras', 'invierno'], description: 'Palabras clave para las recomendaciones (máx. 10)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ example: '2026-11-25T23:00:00.000Z', description: 'Fecha programada (se anuncia en GET /lives?status=SCHEDULED). Omitida = live para empezar ya' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ type: [String], example: [UUID], description: 'Productos de la tienda para el catálogo del live (precio normal). Para precio de live usa PUT /lives/:id/products' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  productIds?: string[];
}

export class UpdateLiveDto {
  @ApiPropertyOptional({ minLength: 3, maxLength: 100 })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  title?: string;

  @ApiPropertyOptional({ maxLength: 1000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  coverUrl?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ nullable: true, example: '2026-11-25T23:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string | null;
}

export class LiveCatalogItemDto {
  @ApiProperty({ example: UUID })
  @IsUUID()
  productId: string;

  @ApiPropertyOptional({ example: 99.9, nullable: true, description: 'Precio solo durante el live (menor al precio normal). null = precio normal / de oferta' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.5)
  livePrice?: number | null;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class SetLiveCatalogDto {
  @ApiProperty({ type: [LiveCatalogItemDto], description: 'Reemplaza el catálogo del live (máx. 100 productos de tu tienda)' })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LiveCatalogItemDto)
  items: LiveCatalogItemDto[];
}

export class PinLiveProductDto {
  @ApiPropertyOptional({ example: UUID, nullable: true, description: 'Producto del catálogo que se muestra en pantalla. null = quitar el fijado' })
  @IsOptional()
  @IsUUID()
  productId?: string | null;
}

export class EndLiveDto {
  @ApiPropertyOptional({ example: 'Gracias por acompañarnos', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class ModerateLiveDto {
  @ApiProperty({ example: UUID, description: 'userId del espectador' })
  @IsUUID()
  userId: string;

  @ApiProperty({ enum: ['MUTE', 'UNMUTE', 'KICK'] })
  @IsIn(['MUTE', 'UNMUTE', 'KICK'])
  action: 'MUTE' | 'UNMUTE' | 'KICK';
}

// ------------------------------------------------------------------ listados

export class ListLivesQueryDto {
  @IsOptional()
  @IsIn(['all', 'following'])
  scope?: 'all' | 'following';

  @ApiPropertyOptional({ enum: ['LIVE', 'SCHEDULED', 'ENDED'], default: 'LIVE' })
  @IsOptional()
  @IsIn(['LIVE', 'SCHEDULED', 'ENDED'])
  status?: 'LIVE' | 'SCHEDULED' | 'ENDED';

  @ApiPropertyOptional({ example: UUID })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ example: UUID, description: 'Lives de una tienda (SellerProfile.id)' })
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @ApiPropertyOptional({ example: 'zapatillas', description: 'Busca en título, tags, tienda y productos del catálogo' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class RecommendedLivesQueryDto {
  @IsOptional()
  @IsIn(['live', 'upcoming'])
  section?: 'live' | 'upcoming';

  @ApiPropertyOptional({
    example: 'zapatillas nike,polera oversize',
    description: 'Búsquedas recientes del usuario separadas por coma (el front guarda las últimas). Se suman a sus favoritos y compras.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  interests?: string;

  @ApiPropertyOptional({ default: 10, maximum: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  limit?: number;
}

// ------------------------------------------------------------------ regalos y monedas

export class SendGiftDto {
  @ApiProperty({ example: UUID, description: 'GET /lives/gifts' })
  @IsUUID()
  giftTypeId: string;

  @ApiPropertyOptional({ example: 1, default: 1, maximum: GIFT_MAX_QUANTITY })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(GIFT_MAX_QUANTITY)
  quantity?: number;

  @ApiProperty({ example: '6b1f0c2e-…', description: 'Id único que genera la app por cada toque (uuid). Reintentar con el mismo id NO descuenta dos veces' })
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9_-]+$/)
  clientRequestId: string;
}

export class PurchaseCoinsDto {
  @ApiProperty({ example: UUID, description: 'GET /coins/packages' })
  @IsUUID()
  packageId: string;
}

export class CoinHistoryQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

// ------------------------------------------------------------------ admin

export class UpsertGiftTypeDto {
  @ApiProperty({ example: 'Rosa' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name: string;

  @ApiProperty({ example: 'https://cdn.example.com/gifts/rosa.png', description: 'Imagen del regalo (POST /storage/upload)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  imageUrl: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/gifts/rosa.json', nullable: true, description: 'Animación (Lottie / webp) opcional' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  animationUrl?: string | null;

  @ApiProperty({ example: 10, description: 'Precio en monedas' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  coins: number;

  @ApiProperty({ example: 30, description: '% que se queda la plataforma (0–100). La tienda recibe el resto' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  platformPercentage?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpsertCoinPackageDto {
  @ApiProperty({ example: '100 monedas' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name: string;

  @ApiProperty({ example: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  coins: number;

  @ApiPropertyOptional({ example: 10, default: 0, description: 'Monedas de regalo (no se cobran, sí se pagan a la tienda cuando se usan)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  bonusCoins?: number;

  @ApiProperty({ example: 10, description: 'Precio en Bs (QR)' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  price: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpdateGiftTypeDto extends PartialType(UpsertGiftTypeDto) {}
export class UpdateCoinPackageDto extends PartialType(UpsertCoinPackageDto) {}

export class CoinValueDto {
  @ApiProperty({ example: 0.1, description: 'Valor en Bs de 1 moneda al convertir regalos en dinero para la tienda' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(1000)
  coinValueBs: number;
}

export class AdjustCoinsDto {
  @ApiProperty({ example: UUID })
  @IsUUID()
  userId: string;

  @ApiProperty({ example: 50, description: 'Monedas a sumar (+) o restar (−). No puede dejar el saldo negativo' })
  @Type(() => Number)
  @IsInt()
  @NotEquals(0)
  @Min(-10_000_000)
  @Max(10_000_000)
  coins: number;

  @ApiProperty({ example: 'Compensación por recarga duplicada' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  note: string;
}

export class GiftPayoutsQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'PROCESSING', 'PAID', 'FAILED'] })
  @IsOptional()
  @IsIn(['PENDING', 'PROCESSING', 'PAID', 'FAILED'])
  status?: 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class RecommendationEventDto {
  @IsUUID()
  liveId: string;

  @IsIn(['live', 'upcoming'])
  section: 'live' | 'upcoming';

  @IsString()
  @MaxLength(120)
  reason: string;

  @IsIn(['impression', 'click'])
  kind: 'impression' | 'click';
}

// ------------------------------------------------------------------ microservicio → back

export const LIVE_EVENT_TYPES = ['stream.started', 'stream.ended', 'live.stats', 'recording.ready', 'comment.flagged', 'live.viewer.left'] as const;
export type LiveEventType = (typeof LIVE_EVENT_TYPES)[number];

export class LiveServiceEventDto {
  @ApiProperty({ example: 'evt_01J…', description: 'Id único del evento (deduplicación)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  id: string;

  @ApiProperty({ enum: LIVE_EVENT_TYPES })
  @IsIn(LIVE_EVENT_TYPES as unknown as string[])
  type: LiveEventType;

  @ApiProperty({ example: UUID })
  @IsUUID()
  liveId: string;

  @ApiPropertyOptional({ example: 'room_8f2…' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  roomId?: string;

  @ApiPropertyOptional({ description: 'Datos del evento (ver docs/lives-microservicio.md §6)' })
  @IsOptional()
  @IsObject()
  data?: Record<string, any>;

  @ApiPropertyOptional({ example: '2026-11-25T23:05:00.000Z' })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;
}
