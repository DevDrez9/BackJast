import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment, IdentityPurpose, IdentityStatus, RiderApplicationStatus, RiderType } from '@prisma/client';
import { Type } from 'class-transformer';
import { Equals, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';
import { CleanPhone } from '../../common/decorators/phone.decorator';

export class StartIdentityDto {
  @ApiProperty({ enum: IdentityPurpose, example: 'SELLER' }) @IsEnum(IdentityPurpose) purpose: IdentityPurpose;
  @ApiProperty({ example: '1234567', description: 'Número de carnet (CI) declarado' })
  @ValidateIf((dto: StartIdentityDto) => dto.purpose !== IdentityPurpose.SELLER)
  @IsString()
  @Matches(/^\d{5,12}(-?[A-Za-z0-9]{1,3})?$/, { message: 'Número de carnet inválido' })
  ciNumber: string;
  @ApiProperty({ example: true, description: 'Consentimiento para tratar su imagen y datos del carnet' })
  @ValidateIf((dto: StartIdentityDto) => dto.purpose !== IdentityPurpose.SELLER)
  @IsBoolean()
  @Equals(true, { message: 'Debes aceptar el tratamiento de tus datos para verificar tu identidad' })
  consent: boolean;
}

export class StartDiditSessionDto {
  @ApiProperty({ enum: [IdentityPurpose.SELLER] })
  @Equals(IdentityPurpose.SELLER)
  purpose: typeof IdentityPurpose.SELLER;

  @ApiPropertyOptional({ example: '1234567', description: 'Número de carnet (CI) declarado' })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @Matches(/^\d{5,12}(-?[A-Za-z0-9]{1,3})?$/, { message: 'Número de carnet inválido' })
  ciNumber?: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  @Equals(true, { message: 'Debes aceptar el tratamiento de tus datos para verificar tu identidad' })
  consent: boolean;
}

export class UploadIdentityBody {
  @ApiProperty({ type: 'string', format: 'binary' }) file: any;
}

export class IdentityKindParam {
  @IsIn(['CI_FRONT', 'CI_BACK', 'SELFIE']) kind: 'CI_FRONT' | 'CI_BACK' | 'SELFIE';
}

export class IdentityReviewQueryDto {
  @ApiPropertyOptional({ enum: IdentityStatus, default: 'MANUAL_REVIEW' }) @IsOptional() @IsEnum(IdentityStatus) status?: IdentityStatus;
  @ApiPropertyOptional({ enum: IdentityPurpose }) @IsOptional() @IsEnum(IdentityPurpose) purpose?: IdentityPurpose;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class IdentityDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ example: 'La selfie no coincide con la foto del carnet' }) @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class RiderApplicationDto {
  @ApiPropertyOptional({ enum: RiderType, default: 'STANDARD', description: 'PRIORITY: un paquete directo tienda → comprador. STANDARD: rutas del depósito.' })
  @IsOptional() @IsEnum(RiderType) riderType?: RiderType;
  @ApiProperty({ enum: BolivianDepartment }) @IsEnum(BolivianDepartment) department: BolivianDepartment;
  @ApiProperty({ example: 'El Alto' }) @IsString() @IsNotEmpty() @CanonicalCity() city: string;
  @ApiProperty({ example: 'Moto' }) @IsString() @MinLength(2) @MaxLength(50) vehicleType: string;
  @ApiPropertyOptional({ example: '1234ABC' }) @IsOptional() @IsString() @MaxLength(20) licensePlate?: string;
  @ApiPropertyOptional({ example: 'María Quispe' }) @IsOptional() @IsString() @MaxLength(80) emergencyContactName?: string;
  @ApiPropertyOptional({ example: '70000002' }) @IsOptional() @CleanPhone() @Matches(/^\+?\d{7,15}$/, { message: 'El celular debe tener entre 7 y 15 dígitos' }) emergencyContactPhone?: string;
}

export class RiderApplicationsQueryDto {
  @ApiPropertyOptional({ enum: RiderApplicationStatus, default: 'SUBMITTED' }) @IsOptional() @IsEnum(RiderApplicationStatus) status?: RiderApplicationStatus;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class RejectApplicationDto {
  @ApiProperty({ example: 'Falta la placa del vehículo' }) @IsString() @MinLength(3) @MaxLength(300) reason: string;
  @ApiPropertyOptional({ default: true, description: 'true = puede corregir y reenviar (NEEDS_CHANGES); false = rechazo definitivo' })
  @IsOptional() @IsBoolean() needsChanges?: boolean;
}
