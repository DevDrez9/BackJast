import { ProductAudience } from '@prisma/client';
import { IsOptional, IsString, IsEnum, IsInt, Min, Max, IsUUID, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { BolivianDepartment } from '@prisma/client';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';

export class SearchProductDto {
  @ApiProperty({required:false}) @IsOptional() @IsUUID() businessId?:string;
  @ApiProperty({ required: false, enum: ProductAudience })
  @IsOptional()
  @IsEnum(ProductAudience)
  audience?: ProductAudience;

  @ApiProperty({ required: false, description: 'Búsqueda de texto en título o descripción' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiProperty({ enum: BolivianDepartment, required: false })
  @IsOptional()
  @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiProperty({ required: false, example: 'La Paz', description: 'Coincidencia parcial, sin distinguir mayúsculas' })
  @IsOptional()
  @IsString()
  @CanonicalCity()
  city?: string;

  @ApiProperty({ required: false, format: 'uuid', description: 'Trae productos de todas las subcategorías de esa categoría (se ignora si viene subcategoryId)' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({ required: false, format: 'uuid' })
  @IsOptional()
  @IsUUID()
  subcategoryId?: string;

  @ApiProperty({ required: false, format: 'uuid', description: 'Solo productos de esta tienda (SellerProfile.id). Página de tienda' })
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @ApiProperty({ required: false, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty({ required: false, default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiProperty({ required: false, description: 'Scroll infinito: mandar el `nextCursor` anterior (id de producto, `m:<n>` en MeiliSearch o `x:<semilla>:<offset>` en mix). Si viene, se ignora page' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiProperty({
    required: false,
    enum: ['recent', 'popular', 'mix'],
    default: 'recent',
    description: '`recent` = más recientes. `popular` = más vistos. `mix` = orden variado sin `q` ni `sellerId`. Con `q` y MeiliSearch, sin sort se ordena por relevancia.',
  })
  @IsOptional()
  @IsIn(['recent', 'popular', 'mix'])
  sort?: 'recent' | 'popular' | 'mix';

  @ApiProperty({
    required: false,
    enum: ['card', 'full'],
    default: 'card',
    description: '`card` (por defecto) = tarjeta liviana para listados. `full` = producto completo como antes (TEMPORAL, para migrar el front; se va a quitar).',
  })
  @IsOptional()
  @IsIn(['card', 'full'])
  view?: 'card' | 'full';
}
