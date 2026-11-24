import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';
import { IsNotEmpty, IsString, IsUrl, IsOptional, IsBoolean } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateCategoryDto {
  @ApiProperty({ example: 'Electrónica' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'https://.../categories/uuid.webp', required: false })
  @IsUrl(UPLOAD_URL_OPTIONS, { message: 'La imagen de la categoría debe ser una URL válida' })
  @IsOptional()
  imageUrl?: string;

  @ApiProperty({ required: false, default: false, description: 'true para "Ropa": los productos de tiendas de esta categoría deben traer medidas por talla' })
  @IsOptional()
  @IsBoolean()
  requiresMeasurements?: boolean;
}
