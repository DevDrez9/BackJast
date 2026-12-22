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

  @ApiProperty({ required: false, description: 'Scroll infinito: mandar el `nextCursor` de la respuesta anterior (es un id de producto, o `m:<n>` si la búsqueda la resolvió MeiliSearch). Si viene, se ignora page' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiProperty({
    required: false,
    enum: ['recent', 'popular'],
    default: 'recent',
    description: '`recent` = fecha de publicación (más recientes primero). `popular` = más vistos. Con `q` y Meilisearch, sin sort ordena por relevancia.',
  })
  @IsOptional()
  @IsIn(['recent', 'popular'])
  sort?: 'recent' | 'popular';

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
