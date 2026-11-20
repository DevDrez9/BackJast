import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { BolivianDepartment } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';
import { CleanPhone } from '../../common/decorators/phone.decorator';

const HHMM = /^\d{2}:\d{2}$/;

/**
 * Ubicación de entrega: zona del admin (GET /delivery-zones) + pin en el mapa +
 * referencia corta. Ya no se escribe una dirección: el repartidor llega por el
 * pin y la zona (con su color) ordena el depósito y las rutas.
 */
export class CreateAddressDto {
  @ApiPropertyOptional({ example: 'Casa' })
  @IsOptional() @IsString() @MaxLength(40)
  label?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Zona de reparto (GET /delivery-zones). Define departamento y ciudad. Obligatoria en las ciudades con delivery (La Paz, Cochabamba, Santa Cruz). ' +
      'En las demás ciudades va sin zona y sin pin, con `department` + `city`: el pedido llega a la transportadora y se recoge ahí (19-11).',
  })
  @IsOptional() @IsUUID()
  zoneId?: string;

  @ApiPropertyOptional({ example: -16.5103, description: 'Pin de entrega (obligatorio con zona)' })
  @IsOptional() @Type(() => Number) @IsLatitude()
  lat?: number;

  @ApiPropertyOptional({ example: -68.1267 })
  @IsOptional() @Type(() => Number) @IsLongitude()
  lng?: number;

  @ApiPropertyOptional({ example: 'Portón negro, frente a la farmacia', description: 'Referencia corta para encontrar el lugar' })
  @IsOptional() @IsString() @MaxLength(150)
  reference?: string;

  @ApiProperty({ example: '70000000', description: 'Teléfono de contacto para la entrega' })
  @CleanPhone() @IsString() @Matches(/^\+?\d{7,15}$/, { message: 'Teléfono inválido' })
  phone: string;

  @ApiPropertyOptional({ example: '15:00', nullable: true, description: 'Desde qué hora puede recibir (hora de Bolivia). Junto con receptionTo; null = cualquier hora del reparto' })
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(HHMM, { message: 'receptionFrom debe tener el formato HH:mm' })
  receptionFrom?: string | null;

  @ApiPropertyOptional({ example: '18:00', nullable: true, description: 'Hasta qué hora puede recibir' })
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(HHMM, { message: 'receptionTo debe tener el formato HH:mm' })
  receptionTo?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ enum: BolivianDepartment, description: 'Solo sin zona (ciudad sin delivery: recoge en la transportadora). Con zona se toma de la zona' })
  @IsOptional() @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiPropertyOptional({ description: 'Solo sin zona (ciudad sin delivery). Con zona se toma de la zona' })
  @IsOptional() @IsString() @MaxLength(80) @CanonicalCity()
  city?: string;
}

export class UpdateAddressDto extends PartialType(CreateAddressDto) {}
