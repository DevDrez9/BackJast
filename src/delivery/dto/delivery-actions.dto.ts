import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryStatus } from '@prisma/client';
import { IsDateString, IsEnum, IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, IsUUID, Length, Matches, MaxLength } from 'class-validator';

export class DeliverShipmentDto {
  @ApiProperty({ example: '482913', description: 'PIN de 6 dígitos que muestra la app del comprador' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El PIN debe tener 6 dígitos' })
  code: string;

  @ApiPropertyOptional({ description: 'Foto de la entrega (URL de /storage)' })
  @IsOptional()
  @IsUrl(UPLOAD_URL_OPTIONS, { message: 'La foto de la entrega debe ser una URL válida' })
  proofPhotoUrl?: string;
}

export class DispatchShipmentDto {
  @ApiProperty({ example: 'Trans Copacabana' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  carrierName: string;

  @ApiPropertyOptional({ example: 'GUIA-000123' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  carrierTrackingCode?: string;

  @ApiPropertyOptional({ description: 'Foto del comprobante de la encomienda' })
  @IsOptional()
  @IsUrl(UPLOAD_URL_OPTIONS, { message: 'El comprobante de la encomienda debe ser una URL válida' })
  carrierReceiptUrl?: string;
}

export class FailShipmentDto {
  @ApiProperty({ example: 'El comprador no estaba en el domicilio' })
  @IsString()
  @Length(5, 500)
  reason: string;
}

export class ListMyShipmentsQueryDto {
  @ApiPropertyOptional({ enum: DeliveryStatus })
  @IsOptional()
  @IsEnum(DeliveryStatus)
  status?: DeliveryStatus;
}

export class RiderEarningsQueryDto {
  @ApiPropertyOptional({ example: '2026-10-01', description: 'Desde. `YYYY-MM-DD` = desde las 00:00 en hora de Bolivia. Por defecto: hace 30 días' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-10-31', description: 'Hasta. `YYYY-MM-DD` = hasta las 23:59 en hora de Bolivia. Por defecto: ahora. Rango máximo: 366 días' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['day', 'week'], default: 'day', description: 'Agrupación de `items` (semana = lunes a domingo), en hora de Bolivia' })
  @IsOptional()
  @IsIn(['day', 'week'])
  groupBy?: 'day' | 'week';
}

export class PickupStoreDto {
  @ApiPropertyOptional({ example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70', description: 'Tienda (sellerId) donde está el repartidor. Sin él se recogen todas las órdenes pendientes del envío' })
  @IsOptional()
  @IsUUID('4', { message: 'sellerId debe ser un UUID' })
  sellerId?: string;
}
