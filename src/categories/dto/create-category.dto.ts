import { IsNotEmpty, IsString, IsUrl, IsOptional, IsBoolean } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateCategoryDto {
  @ApiProperty({ example: 'Electrónica' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'https://.../categories/uuid.webp', required: false })
  @IsUrl()
  @IsOptional()
  imageUrl?: string;

  @ApiProperty({ required: false, default: false, description: 'true para "Ropa": los productos de tiendas de esta categoría deben traer medidas por talla' })
  @IsOptional()
  @IsBoolean()
  requiresMeasurements?: boolean;
}
