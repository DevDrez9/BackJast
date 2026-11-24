import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';
import { IsNotEmpty, IsString, IsUrl, IsOptional, IsArray, ArrayMaxSize, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateSubcategoryDto {
  @ApiProperty({ example: 'Smartphones' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'https://.../categories/uuid.webp', required: false })
  @IsUrl(UPLOAD_URL_OPTIONS, { message: 'La imagen de la subcategoría debe ser una URL válida' })
  @IsOptional()
  imageUrl?: string;

  @ApiProperty({
    required: false,
    type: [String],
    example: ['largo', 'ancho_pecho', 'hombros', 'largo_manga'],
    description: 'Medidas obligatorias de esta prenda (en snake_case). Solo aplica si la categoría requiere medidas',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @Matches(/^[a-z][a-z0-9_]{1,29}$/, { each: true, message: 'Cada medida debe ser snake_case (ej. largo_manga)' })
  measurementFields?: string[];
}
