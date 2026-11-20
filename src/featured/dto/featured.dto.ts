import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment, FeaturedCreditStatus, FeaturedTarget, PlacementStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsUUID, Max, Min, ValidateIf } from 'class-validator';

export class UpsertFeaturedRateDto {
  @ApiProperty({ enum: FeaturedTarget }) @IsEnum(FeaturedTarget) target: FeaturedTarget;

  @ApiPropertyOptional({ enum: BolivianDepartment, description: 'Vacío = tarifa para todo el país' })
  @IsOptional() @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiProperty({ example: 10, description: 'Precio por día en Bs' })
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  pricePerDay: number;

  @ApiPropertyOptional({ type: 'integer', nullable: true, example: 8, description: 'Cupos simultáneos (null u omitido = sin límite)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  maxSlots?: number | null;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) minDays?: number;
  @ApiPropertyOptional({ default: 30 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) maxDays?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreatePlacementDto {
  @ApiProperty({ enum: FeaturedTarget, description: 'STORE = destacar la tienda; PRODUCT = destacar un producto' })
  @IsEnum(FeaturedTarget)
  target: FeaturedTarget;

  @ApiPropertyOptional({ description: 'Obligatorio si target=PRODUCT' })
  @ValidateIf((o) => o.target === 'PRODUCT')
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ example: '2026-10-05T00:00:00-04:00', description: 'Inicio del destacado (por defecto: apenas se confirme el pago)' })
  @IsOptional() @IsDateString()
  startsAt?: string;

  @ApiProperty({ example: 7 })
  @Type(() => Number) @IsInt() @Min(1) @Max(365)
  days: number;
}

export class AvailabilityQueryDto {
  @ApiProperty({ enum: FeaturedTarget }) @IsEnum(FeaturedTarget) target: FeaturedTarget;
  @ApiPropertyOptional({ enum: BolivianDepartment }) @IsOptional() @IsEnum(BolivianDepartment) department?: BolivianDepartment;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiProperty({ example: 7 }) @Type(() => Number) @IsInt() @Min(1) @Max(365) days: number;
}

export class ListPlacementsQueryDto {
  @ApiPropertyOptional({ enum: PlacementStatus }) @IsOptional() @IsEnum(PlacementStatus) status?: PlacementStatus;
  @ApiPropertyOptional({ enum: FeaturedTarget }) @IsOptional() @IsEnum(FeaturedTarget) target?: FeaturedTarget;
}

export class CancelPlacementDto {
  @ApiPropertyOptional({ default: true, description: 'Reembolsar los días no usados (prorrateado)' })
  @IsOptional() @IsBoolean()
  refund?: boolean;
}

export class RevenueQueryDto {
  @ApiProperty({ example: '2026-10-01' }) @IsDateString() from: string;
  @ApiProperty({ example: '2026-10-31' }) @IsDateString() to: string;
}

export class RedeemCreditDto {
  @ApiProperty({ format: 'uuid', description: 'Producto activo de la tienda a destacar' })
  @IsUUID()
  productId: string;

  @ApiPropertyOptional({ example: '2026-10-20T00:00:00-04:00', description: 'Inicio (por defecto: ahora). Hasta 60 días por adelantado' })
  @IsOptional() @IsDateString()
  startsAt?: string;
}

export class ListCreditsQueryDto {
  @ApiPropertyOptional({ enum: FeaturedCreditStatus }) @IsOptional() @IsEnum(FeaturedCreditStatus) status?: FeaturedCreditStatus;
}
