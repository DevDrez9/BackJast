import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryType } from '@prisma/client';
import { DELIVERY_TYPE_DESCRIPTION, ReceptionWindowInput } from '../../cart/dto/checkout-cart.dto';

export class CreateOrderDto extends ReceptionWindowInput {
  @ApiProperty({ example: 'uuid-del-producto' })
  @IsString()
  @IsNotEmpty()
  productId: string;

  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity: number;

  @ApiPropertyOptional({ description: 'BuyerAddress.id (GET /users/me/addresses) donde se entrega el pedido' })
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional({ example: 'M', description: 'Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`)' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  size?: string;

  @ApiPropertyOptional({ enum: DeliveryType, default: DeliveryType.STANDARD, description: DELIVERY_TYPE_DESCRIPTION })
  @IsOptional()
  @IsEnum(DeliveryType)
  deliveryType?: DeliveryType;

  @ApiPropertyOptional({ format: 'uuid', description: 'Compra dentro de un live (GET /lives/:id). El producto debe estar en el catálogo del live; mientras está EN VIVO se cobra su precio de live (si es menor). Descuenta el mismo stock del producto.' })
  @IsOptional()
  @IsUUID()
  liveId?: string;
}

/** Cotización de "comprar ahora": mismos campos que POST /orders. */
export class QuoteOrderDto extends CreateOrderDto {}
