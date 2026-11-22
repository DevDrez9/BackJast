import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsString, IsUUID, Min } from 'class-validator';

export class CreateProductVariantDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  stockAvailable: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sku?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  size?: string;
}

export class UpdateProductVariantDto extends CreateProductVariantDto {
  @ApiPropertyOptional({ description: 'ID de una variante del producto. Si se omite, crea una nueva.' })
  @IsOptional()
  @IsUUID()
  id?: string;
}
