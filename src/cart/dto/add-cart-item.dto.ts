import { IsString, IsNotEmpty, IsInt, IsOptional, Max, MaxLength, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AddCartItemDto {
  @ApiProperty({ example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70', description: 'Id del producto (debe estar ACTIVE)' })
  @IsString()
  @IsNotEmpty()
  productId: string;

  @ApiProperty({ example: 1, minimum: 1, description: 'Unidades a sumar. Si el producto ya está en el carrito, se SUMA a la cantidad existente' })
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity: number;

  @ApiPropertyOptional({
    example: 'M',
    description:
      'Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`); prohibida si no tiene. ' +
      'El mismo producto en otra talla es otro ítem del carrito. El stock es único por producto (suma todas las tallas)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  size?: string;
}

export class UpdateCartItemDto {
  @ApiProperty({ example: 2, minimum: 1, maximum: 1000, description: 'Nueva cantidad del ítem (reemplaza la anterior)' })
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity: number;
}
