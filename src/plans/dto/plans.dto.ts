import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BillingPeriod, SellerSubscriptionStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class PlanOptionInputDto {
  @ApiProperty({ enum: BillingPeriod, example: 'MONTHLY', description: 'NONE = sin suscripción (solo comisión)' })
  @IsEnum(BillingPeriod)
  billingPeriod: BillingPeriod;

  @ApiProperty({ example: 49, description: 'Precio en Bs del período. Debe ser 0 en NONE y mayor a 0 en MONTHLY/ANNUAL.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  price: number;

  @ApiProperty({ example: 4, description: 'Comisión % por venta mientras rige esta opción. 0 = solo suscripción.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionPercentage: number;
}

export class CreatePlanDto {
  @ApiProperty({ example: 'PRO', description: 'Código estable en mayúsculas (A-Z, 0-9, _).' })
  @IsString()
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'El código debe tener 2 a 40 caracteres A-Z, 0-9 o _' })
  code: string;

  @ApiProperty({ example: 'Tienda Pro' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @ApiPropertyOptional({ example: 'Más ventas al mes y comisión más baja pagando anual' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ default: true, description: 'false = solo lo asigna el admin' })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Plan de toda tienda sin suscripción. Debe tener una opción NONE.' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ example: 50, nullable: true, description: 'Ventas por mes (null = sin límite)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  salesLimitPerPeriod?: number | null;

  @ApiPropertyOptional({ example: 100, nullable: true, description: 'Productos activos (null = sin límite)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  activeProductsLimit?: number | null;

  @ApiPropertyOptional({ default: false, description: 'Beneficio: reporte de ganancias (GET /stores/me/earnings)' })
  @IsOptional()
  @IsBoolean()
  hasEarningsReport?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Beneficio PRÓXIMAMENTE: acceso a lives sin verificación (solo se muestra)' })
  @IsOptional()
  @IsBoolean()
  hasLivesWithoutVerification?: boolean;

  @ApiPropertyOptional({ example: 100, nullable: true, description: 'Beneficio: 1 producto destacado gratis cada N ventas concretadas (null = sin el beneficio)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  featuredEverySales?: number | null;

  @ApiPropertyOptional({ example: 7, default: 7, description: 'Días de destacado de cada premio' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  featuredRewardDays?: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Plan al que pasa la tienda cuando vence la suscripción (debe tener opción NONE). null = plan por defecto.' })
  @IsOptional()
  @IsUUID()
  fallbackPlanId?: string | null;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiProperty({ type: [PlanOptionInputDto], description: 'Una opción por período (NONE, MONTHLY, ANNUAL).' })
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => PlanOptionInputDto)
  options: PlanOptionInputDto[];
}

export class UpdatePlanDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPublic?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) salesLimitPerPeriod?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) activeProductsLimit?: number | null;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) @IsOptional() @IsUUID() fallbackPlanId?: string | null;
  @ApiPropertyOptional({ description: 'Beneficio: reporte de ganancias' }) @IsOptional() @IsBoolean() hasEarningsReport?: boolean;
  @ApiPropertyOptional({ description: 'Beneficio PRÓXIMAMENTE: lives sin verificación' }) @IsOptional() @IsBoolean() hasLivesWithoutVerification?: boolean;
  @ApiPropertyOptional({ nullable: true, description: '1 destacado gratis cada N ventas (null = quitar)' }) @IsOptional() @IsInt() @Min(1) @Max(100000) featuredEverySales?: number | null;
  @ApiPropertyOptional({ description: 'Días de cada premio' }) @IsOptional() @IsInt() @Min(1) @Max(60) featuredRewardDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() sortOrder?: number;
}

export class SubscribeDto {
  @ApiProperty({ format: 'uuid', description: 'Opción del plan (GET /plans → options[].id)' })
  @IsUUID()
  planOptionId: string;
}

export class UpdateMySubscriptionDto {
  @ApiPropertyOptional({ description: 'Recordar y generar la renovación al vencer' })
  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;

  @ApiPropertyOptional({ description: 'true = no renovar: al terminar el período pasa al plan de respaldo' })
  @IsOptional()
  @IsBoolean()
  cancelAtPeriodEnd?: boolean;
}

export class AssignPlanDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  planOptionId: string;

  @ApiPropertyOptional({ default: false, description: 'true = genera el QR para que la tienda pague; false = se activa sin cobro' })
  @IsOptional()
  @IsBoolean()
  charge?: boolean;

  @ApiPropertyOptional({ example: '2026-10-13T00:00:00Z', description: 'Inicio (sin cobro). Por defecto ahora.' })
  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @ApiPropertyOptional({ example: '2027-10-13T00:00:00Z', description: 'Fin (sin cobro). Por defecto inicio + período de la opción.' })
  @IsOptional()
  @IsDateString()
  periodEnd?: string;

  @ApiPropertyOptional({ example: 'Acuerdo comercial feria 2026' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ListSubscriptionsQueryDto {
  @ApiPropertyOptional({ enum: SellerSubscriptionStatus })
  @IsOptional()
  @IsEnum(SellerSubscriptionStatus)
  status?: SellerSubscriptionStatus;

  @ApiPropertyOptional({ description: 'Solo las que vencen antes de esta fecha' })
  @IsOptional()
  @IsDateString()
  expiringBefore?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class RevenueQueryDto {
  @ApiProperty({ example: '2026-10-01' }) @IsDateString() from: string;
  @ApiProperty({ example: '2026-10-31' }) @IsDateString() to: string;
}
