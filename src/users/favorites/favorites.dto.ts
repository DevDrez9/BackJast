import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';

export class AddFavoriteDto {
  @ApiProperty({ format: 'uuid', description: 'Product.id' })
  @IsUUID()
  productId: string;
}

export class SyncFavoritesDto {
  @ApiProperty({ type: [String], format: 'uuid', maxItems: 200, description: 'Favoritos guardados en el teléfono para subir al servidor (se suman, no reemplazan)' })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  productIds: string[];
}
