import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { BolivianDepartment } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsLatitude, IsLongitude, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';

export class CreateDeliveryZoneDto {
  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' })
  @IsEnum(BolivianDepartment)
  department: BolivianDepartment;

  @ApiProperty({ example: 'La Paz' })
  @IsString() @IsNotEmpty() @MaxLength(80)
  @CanonicalCity()
  city: string;

  @ApiProperty({ example: 'Sopocachi', description: 'Nombre que ven el comprador y la tienda al elegir su zona' })
  @IsString() @IsNotEmpty() @MaxLength(60)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value))
  name: string;

  @ApiProperty({ example: 'SOP', description: 'Código corto (1-6 letras/números) que se imprime en la etiqueta' })
  @IsString() @IsNotEmpty() @MaxLength(10)
  code: string;

  @ApiProperty({ example: '#E53935', description: 'Color de la zona (#RRGGBB): etiqueta QR, estantes y mapa. Único entre las zonas activas del área' })
  @IsString() @Matches(/^#?[0-9a-fA-F]{6}$/, { message: 'El color debe tener el formato #RRGGBB' })
  color: string;

  @ApiPropertyOptional({ example: 10, description: 'Orden en la lista' })
  @IsOptional() @IsInt() @Min(0) @Max(10000)
  sortOrder?: number;

  @ApiPropertyOptional({ example: -16.5103, description: 'Centro de la zona (para centrar el mapa)' })
  @IsOptional() @IsLatitude()
  lat?: number;

  @ApiPropertyOptional({ example: -68.1265 })
  @IsOptional() @IsLongitude()
  lng?: number;

  @ApiPropertyOptional({ example: 1500, description: 'Radio aproximado en metros' })
  @IsOptional() @IsInt() @Min(50) @Max(100000)
  radiusM?: number;
}

export class UpdateDeliveryZoneDto extends PartialType(CreateDeliveryZoneDto) {
  @ApiPropertyOptional({ description: 'false = la zona deja de ofrecerse (las direcciones que la usan deben elegir otra)' })
  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class ListZonesQueryDto {
  @ApiPropertyOptional({ enum: BolivianDepartment })
  @IsOptional() @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiPropertyOptional({ example: 'La Paz', description: 'Zonas de esa ciudad' })
  @IsOptional() @IsString() @MaxLength(80)
  @CanonicalCity()
  city?: string;
}

export class AdminListZonesQueryDto extends ListZonesQueryDto {
  @ApiPropertyOptional({ description: 'Incluir zonas inactivas' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeInactive?: boolean;
}
