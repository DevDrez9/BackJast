import { NormalizeEmail } from '../../../common/decorators/email.decorator';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { BolivianDepartment, RunStatus, RunType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CleanPhone } from '../../../common/decorators/phone.decorator';

export class CreateWarehouseDto {
  @ApiProperty({ example: 'LPZ', description: 'Código corto (2-8 letras/números), va en el código de estante' })
  @Matches(/^[A-Za-z0-9]{2,8}$/, { message: 'El código debe tener 2 a 8 letras o números' })
  code: string;

  @ApiProperty({ example: 'Depósito La Paz' }) @IsString() @MinLength(2) @MaxLength(80) name: string;
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' }) @IsEnum(BolivianDepartment) department: BolivianDepartment;
  @ApiProperty({ example: 'La Paz' }) @IsString() @MinLength(2) @MaxLength(60) city: string;
  @ApiProperty({ example: 'Av. 6 de Agosto #123' }) @IsString() @MinLength(4) @MaxLength(200) address: string;
  @ApiProperty({ example: -16.5103 }) @Type(() => Number) @IsLatitude() lat: number;
  @ApiProperty({ example: -68.1253 }) @Type(() => Number) @IsLongitude() lng: number;
  @ApiPropertyOptional({ example: '+59170000000' }) @IsOptional() @CleanPhone() @IsString() @MaxLength(20) phone?: string;

  @ApiPropertyOptional({ example: '08:00', description: 'RECOJO (mañana): desde qué hora se generan rutas de recojo (hora de Bolivia)' })
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) routeWindowStart?: string;

  @ApiPropertyOptional({ example: '13:00', description: 'RECOJO: corte de la mañana. A esta hora se genera la última ronda de recojo; lo listo después sale el próximo día hábil' })
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) routeCutoff?: string;

  @ApiPropertyOptional({ example: '14:00', description: 'REPARTO (tarde): inicio. A esta hora se generan solas las rutas de entrega' })
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) deliveryWindowStart?: string;

  @ApiPropertyOptional({ example: '19:00', description: 'REPARTO: fin de la tarde (no se generan rutas de entrega después)' })
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) deliveryWindowEnd?: string;

  @ApiPropertyOptional({ example: [1, 2, 3, 4, 5, 6], description: 'Días hábiles: 1 = lunes … 7 = domingo' })
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) workDays?: number[];

  @ApiPropertyOptional({ example: 10, description: 'Paradas máximas por ruta (con Mapbox v1 el tope es 11)' })
  @IsOptional() @IsInt() @Min(1) @Max(50) maxStopsPerRun?: number;

  @ApiPropertyOptional({ example: 30, description: 'Paquetes máximos por ruta' })
  @IsOptional() @IsInt() @Min(1) @Max(500) maxPackagesPerRun?: number;
}

export class UpdateWarehouseDto extends PartialType(CreateWarehouseDto) {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class AddWarehouseStaffDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Usuario existente. Si no se envía, se crea uno con email/phone/password.' })
  @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional({ example: 'operador@jota.bo' }) @IsOptional() @NormalizeEmail()
  @IsEmail() email?: string;
  @ApiPropertyOptional({ example: '+59171111111' }) @IsOptional() @CleanPhone() @IsString() @MaxLength(20) phone?: string;
  @ApiPropertyOptional({ example: 'Clave123!' }) @IsOptional() @IsString() @MinLength(8) @MaxLength(72) password?: string;
  @ApiPropertyOptional({ example: 'Juan (depósito)' }) @IsOptional() @IsString() @MaxLength(60) displayName?: string;
}

export class DispatchFromWarehouseDto {
  @ApiProperty({ example: 'Trans Copacabana' }) @IsString() @MinLength(2) @MaxLength(80) carrierName: string;
  @ApiPropertyOptional({ example: 'GUIA-123' }) @IsOptional() @IsString() @MaxLength(80) carrierTrackingCode?: string;
  @ApiPropertyOptional({ example: 'https://storage/.../guia.jpg' }) @IsOptional() @IsString() @MaxLength(500) carrierReceiptUrl?: string;
}

export class GenerateRunsDto {
  @ApiPropertyOptional({ enum: RunType, isArray: true, example: ['PICKUP'], description: 'PICKUP solo en la mañana, DELIVERY solo en la tarde. Por defecto: los que estén en horario' })
  @IsOptional() @IsArray() @IsEnum(RunType, { each: true }) types?: RunType[];
}

export class ReceivePackageDto {
  @ApiProperty({ format: 'uuid', description: 'Recepción manual (sin escanear) por id de orden' }) @IsUUID() orderId: string;
}

export class ListRunsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() warehouseId?: string;
  @ApiPropertyOptional({ enum: RunStatus }) @IsOptional() @IsEnum(RunStatus) status?: RunStatus;
  @ApiPropertyOptional({ enum: RunType }) @IsOptional() @IsEnum(RunType) type?: RunType;
  @ApiPropertyOptional({ example: '2026-10-13' }) @IsOptional() @IsDateString() date?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class ReassignRunDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'DeliveryProfile.id (null = liberar la ruta)' })
  @IsOptional() @IsUUID() riderId?: string | null;
}

export class FailStopDto {
  @ApiProperty({ example: 'Tienda cerrada' }) @IsString() @MinLength(3) @MaxLength(300) reason: string;
}

export class WarehouseQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Solo admin: depósito a consultar' }) @IsOptional() @IsUUID() warehouseId?: string;
}

export class CoordsDto {
  @ApiPropertyOptional({ example: -16.5 }) @IsOptional() @Type(() => Number) @IsNumber() @IsLatitude() lat?: number;
  @ApiPropertyOptional({ example: -68.13 }) @IsOptional() @Type(() => Number) @IsNumber() @IsLongitude() lng?: number;
}
