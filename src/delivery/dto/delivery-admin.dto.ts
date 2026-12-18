import { NormalizeEmail } from '../../common/decorators/email.decorator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment, DeliveryStatus, DeliveryType, RiderEmployment, RiderType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional,
  IsString, IsUUID, Length, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';
import { IsAccountPhone, NormalizePhone } from '../../common/decorators/phone.decorator';

export class CreateRiderDto {
  @ApiProperty({ example: 'repartidor1@mail.com' })
  @NormalizeEmail()
  @IsEmail()
  email: string;

  @ApiProperty({ example: '70000001', description: 'Es el usuario del login: se guarda como +591XXXXXXXX' })
  @NormalizePhone()
  @IsString()
  @IsAccountPhone()
  phone: string;

  @ApiProperty({ example: 'ClaveSegura123' })
  @IsString()
  @MinLength(8)
  password: string;

  @ApiProperty({ enum: BolivianDepartment })
  @IsEnum(BolivianDepartment)
  department: BolivianDepartment;

  @ApiProperty({ example: 'La Paz' })
  @IsString()
  @IsNotEmpty()
  @CanonicalCity()
  city: string;

  @ApiPropertyOptional({ example: 'Moto' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  vehicleType?: string;

  @ApiPropertyOptional({ example: '1234ABC' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  licensePlate?: string;

  @ApiPropertyOptional({ enum: RiderType, default: 'STANDARD', description: 'PRIORITY: moto de delivery prioritario. STANDARD: rutas de recojo y entrega desde el depósito.' })
  @IsOptional()
  @IsEnum(RiderType)
  riderType?: RiderType;

  @ApiPropertyOptional({ enum: RiderEmployment, default: 'STAFF', description: 'STAFF = personal de la empresa; ASSOCIATE = asociado' })
  @IsOptional()
  @IsEnum(RiderEmployment)
  employmentType?: RiderEmployment;

  @ApiPropertyOptional({ example: 'Carlos Mamani', description: 'Nombre visible (por defecto, derivado del correo)' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  displayName?: string;
}

export class ListRidersQueryDto {
  @ApiPropertyOptional({ type: Boolean, description: 'true = solo los no verificados. Sin valor: todos' })
  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === '' ? undefined : value === true || value === 'true' || value === '1'))
  @IsBoolean()
  pending?: boolean;
}

export class UpdateRiderDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isVerified?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ enum: BolivianDepartment }) @IsOptional() @IsEnum(BolivianDepartment) department?: BolivianDepartment;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @CanonicalCity() city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(50) vehicleType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) licensePlate?: string;
  @ApiPropertyOptional({ enum: RiderType }) @IsOptional() @IsEnum(RiderType) riderType?: RiderType;
  @ApiPropertyOptional({ enum: RiderEmployment, description: 'STAFF = personal de la empresa; ASSOCIATE = asociado' }) @IsOptional() @IsEnum(RiderEmployment) employmentType?: RiderEmployment;
  @ApiPropertyOptional({ example: 'Carlos Mamani' }) @IsOptional() @IsString() @MinLength(2) @MaxLength(60) displayName?: string;
}

export class UpsertDeliveryRateDto {
  @ApiPropertyOptional({ enum: BolivianDepartment, description: 'Vacío = tarifa general' })
  @IsOptional()
  @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiPropertyOptional({ example: 'La Paz', description: 'Vacío = todo el departamento' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @CanonicalCity()
  city?: string;

  @ApiProperty({ example: 15, description: 'Costo fijo del delivery en Bs' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  fee: number;

  @ApiPropertyOptional({
    example: 25,
    nullable: true,
    description:
      'Tarifa del delivery PRIORITARIO en Bs (independiente de `fee`, no puede ser menor). `null` = sin prioritario en esta tarifa. ' +
      'Si no se envía, al actualizar se conserva la que tenía. Solo aplica a envíos locales.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  priorityFee?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpsertIntercityRateDto {
  @ApiProperty({ enum: BolivianDepartment }) @IsEnum(BolivianDepartment) originDepartment: BolivianDepartment;
  @ApiProperty({ enum: BolivianDepartment }) @IsEnum(BolivianDepartment) destDepartment: BolivianDepartment;

  @ApiProperty({ example: 25, description: 'Transporte entre ciudades (Bs)' })
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0)
  shippingFee: number;

  @ApiProperty({ example: 10, description: 'Delivery extra en la ciudad destino (Bs)' })
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0)
  extraDeliveryFee: number;

  @ApiPropertyOptional({ example: 2, default: 2 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(30)
  estimatedDays?: number;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class AssignShipmentDto {
  @ApiProperty({ description: 'DeliveryProfile.id del repartidor' })
  @IsUUID()
  deliveryProfileId: string;

  @ApiProperty({ enum: ['PICKUP', 'DROPOFF'], description: 'PICKUP = recojo en origen; DROPOFF = entrega en destino (interciudad)' })
  @IsIn(['PICKUP', 'DROPOFF'])
  leg: 'PICKUP' | 'DROPOFF';
}

export class AdminFailShipmentDto {
  @ApiProperty() @IsString() @Length(5, 500) reason: string;
}

export class ListShipmentsQueryDto {
  @ApiPropertyOptional({ enum: DeliveryStatus }) @IsOptional() @IsEnum(DeliveryStatus) status?: DeliveryStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() city?: string;
  @ApiPropertyOptional({ enum: DeliveryType, description: 'Solo envíos normales o prioritarios' }) @IsOptional() @IsEnum(DeliveryType) deliveryType?: DeliveryType;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class DeliveryReportQueryDto {
  @ApiProperty({ example: '2026-10-01' }) @IsDateString() from: string;
  @ApiProperty({ example: '2026-10-31' }) @IsDateString() to: string;
}
