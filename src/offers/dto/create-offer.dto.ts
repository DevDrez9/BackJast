import { IsString, IsNotEmpty, IsEnum, IsNumber, Min, IsDateString, IsOptional, IsInt } from 'class-validator';
import { OfferDiscountType } from '@prisma/client';

import { ApiProperty } from '@nestjs/swagger';

export class CreateOfferDto {
  @ApiProperty({ description: 'ID del producto (propio y ACTIVE)', example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70' })
  @IsString() @IsNotEmpty() productId: string;

  @ApiProperty({ enum: OfferDiscountType, example: 'PERCENTAGE', description: 'Tipo de descuento (porcentaje o monto fijo)' })
  @IsEnum(OfferDiscountType) discountType: OfferDiscountType;

  @ApiProperty({ description: 'PERCENTAGE: 1–90 (%) · FIXED_AMOUNT: Bs a descontar, menor al precio', minimum: 0.01, example: 15 })
  @IsNumber() @Min(0.01) discountValue: number;

  @ApiProperty({ description: 'Fecha de fin (ISO-8601). Se exige endsAt y/o salesLimit', required: false, example: '2026-10-15T23:59:59.000Z' })
  @IsDateString() @IsOptional() endsAt?: string;

  @ApiProperty({ description: 'Límite de unidades vendidas con descuento. Al alcanzarlo la oferta pasa a SOLD_OUT', minimum: 1, required: false, example: 50 })
  @IsInt() @Min(1) @IsOptional() salesLimit?: number;
}
