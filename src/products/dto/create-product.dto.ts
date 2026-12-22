import { ProductAudience } from '@prisma/client';
import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';
import { Type } from 'class-transformer';
import { CreateProductVariantDto } from './product-variant.dto';
import { IsUUID, MaxLength, IsNotEmpty, IsString, IsEnum, IsNumber, Min, IsArray, IsOptional, IsUrl, ArrayMaxSize, IsObject, ValidateNested } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment } from '@prisma/client';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';

export class CreateProductDto {
  @ApiPropertyOptional({type:String,nullable:true}) @IsOptional() @IsUUID() businessId?:string|null;
  @ApiProperty({ required: false, enum: ProductAudience })
  @IsOptional()
  @IsEnum(ProductAudience)
  audience?: ProductAudience;

  @ApiPropertyOptional({ type: [CreateProductVariantDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateProductVariantDto)
  variants?: CreateProductVariantDto[];

  @ApiProperty({ example: 'Samsung Galaxy S23' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ example: 'Teléfono nuevo de 256GB' })
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 500, type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  chatGreeting?: string | null;

  @ApiProperty({ example: 5500.50 })
  @IsNumber()
  @Min(0)
  price: number;

  @ApiPropertyOptional({
    example: 4200,
    nullable: true,
    description:
      'Valor de compra / capital invertido por unidad (Bs). PRIVADO: solo lo ve el dueño de la tienda; no sale en el catálogo. ' +
      'Sirve para calcular la ganancia real (`GET /stores/me/earnings`, `GET /orders/my-sales`). Opcional; `null` lo borra.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  costPrice?: number | null;

  @ApiProperty({ example: 10 })
  @IsNumber()
  @Min(1)
  stockAvailable: number;

  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' })
  @IsEnum(BolivianDepartment)
  @IsNotEmpty()
  department: BolivianDepartment;

  @ApiProperty({ example: 'El Alto' })
  @IsString()
  @IsNotEmpty()
  @CanonicalCity()
  city: string;

  @ApiProperty({ example: 'uuid-subcategoria' })
  @IsString()
  @IsNotEmpty()
  subcategoryId: string;

  @ApiProperty({ maxItems:10, example: ['http://localhost:3003/img1.webp'] })
  @IsArray()
  @ArrayMaxSize(10)
  @IsUrl(UPLOAD_URL_OPTIONS, { each: true, message: 'Cada imagen debe ser una URL válida' })
  @IsOptional()
  imageUrls?: string[];

  @ApiPropertyOptional({
    type: Object,
    description:
      'Medidas de ropa por talla, en cm. OBLIGATORIO si la categoría de la tienda requiere medidas (p. ej. Ropa). ' +
      'Las medidas exigidas dependen de la subcategoría: `GET /categories/subcategories/:id/measurement-fields`.',
    example: {
      unit: 'cm',
      sizes: {
        S: { largo: 68, ancho_pecho: 48, hombros: 42, largo_manga: 20 },
        M: { largo: 70, ancho_pecho: 51, hombros: 44, largo_manga: 21 },
      },
      notes: 'Medidas tomadas con la prenda plana',
    },
  })
  @IsOptional()
  @IsObject()
  measurements?: Record<string, any>;
}
