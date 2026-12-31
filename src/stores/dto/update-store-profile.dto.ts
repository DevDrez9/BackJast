import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';
import { IsNumber, IsArray, ArrayMaxSize, ArrayMinSize, ArrayUnique, ValidateIf, IsBoolean, IsEnum, IsLatitude, IsLongitude, IsNotEmpty, IsOptional, IsString, IsUrl, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment } from '@prisma/client';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';
import { CleanPhone } from '../../common/decorators/phone.decorator';

export class UpdateStoreProfileDto {
  @ApiPropertyOptional({ type: Number, nullable: true }) @IsOptional() @IsNumber() @IsLatitude() publicLat?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) @IsOptional() @IsNumber() @IsLongitude() publicLng?: number | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(120) publicAddress?:
    string | null;
  @ApiPropertyOptional() @ValidateIf((_, v) => v !== undefined) @IsBoolean() showOnMap?: boolean;
  @ApiPropertyOptional({ default: true, description: 'Permitir que usuarios autenticados consulten el WhatsApp de la tienda' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  showWhatsapp?: boolean;
  @ApiPropertyOptional({
    example: 'Tienda Don Pepe',
    minLength: 3,
    maxLength: 60,
    description: 'Nombre público de la tienda (único)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(60)
  storeName?: string;

  @ApiPropertyOptional({
    example: 'http://localhost:3003/uploads/profiles/logo.webp',
    description: 'Subir antes con POST /storage/upload (context=profiles)',
  })
  @IsOptional()
  @IsUrl(UPLOAD_URL_OPTIONS, { message: 'El logo debe ser una URL válida' })
  logoUrl?: string;

  @ApiPropertyOptional({ example: 'http://localhost:3003/uploads/profiles/banner.webp' })
  @IsOptional()
  @IsUrl(UPLOAD_URL_OPTIONS, { message: 'La portada debe ser una URL válida' })
  bannerUrl?: string;

  @ApiPropertyOptional({
    example: 'Ropa urbana importada. Envíos a todo el país.',
    maxLength: 1000,
    description: '«Sobre la tienda» (perfil público). Cadena vacía = quitarla',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Categoría principal de la tienda' })
  @IsOptional()
  @IsUUID()
  storeCategoryId?: string;

  @ApiPropertyOptional({ type: [String], minItems: 1, maxItems: 5 })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  categoryIds?: string[];

  @ApiPropertyOptional({ format: 'uuid', description: 'Subcategoría principal; debe pertenecer a storeCategoryId' })
  @IsOptional()
  @IsUUID()
  storeSubcategoryId?: string;

  @ApiPropertyOptional({ enum: BolivianDepartment, example: 'LA_PAZ' })
  @IsOptional()
  @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiPropertyOptional({ example: 'La Paz', description: 'Ciudad de la tienda (la usa el ranking de tiendas por ciudad)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @CanonicalCity()
  city?: string;

  // ---- Ubicación de recojo (obligatoria para vender): zona + pin + referencia. Sin dirección escrita.

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Zona de recojo (GET /delivery-zones). Fija también department y city de la tienda',
  })
  @IsOptional()
  @IsUUID()
  pickupZoneId?: string;

  @ApiPropertyOptional({
    example: 'Galería Central, planta baja, puesto 12',
    description: 'Referencia corta para el repartidor',
  })
  @IsOptional()
  @IsString()
  @MaxLength(250)
  pickupReference?: string;

  @ApiPropertyOptional({ example: -16.4957, description: 'Pin de recojo (obligatorio para vender)' })
  @IsOptional()
  @Type(() => Number)
  @IsLatitude()
  pickupLat?: number;

  @ApiPropertyOptional({ example: -68.1336 })
  @IsOptional()
  @Type(() => Number)
  @IsLongitude()
  pickupLng?: number;

  @ApiPropertyOptional({ example: '70000000' })
  @IsOptional()
  @CleanPhone()
  @Matches(/^\+?\d{7,15}$/, { message: 'Teléfono de recojo inválido' })
  pickupPhone?: string;

  @ApiPropertyOptional({ example: 'Lun a Sáb 9:00–19:00' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  pickupHours?: string;

  // ---- Respuesta automática del chat

  @ApiPropertyOptional({
    default: true,
    description: 'Enviar un mensaje automático con los detalles del producto al iniciar una conversación',
  })
  @IsOptional()
  @IsBoolean()
  autoReplyEnabled?: boolean;

  @ApiPropertyOptional({
    example: '¡Hola! Gracias por escribir a {tienda}. Un encargado te responderá pronto.',
    description: 'Texto extra del mensaje automático. Variables: {tienda}, {producto}, {precio}',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  autoReplyTemplate?: string;
}
