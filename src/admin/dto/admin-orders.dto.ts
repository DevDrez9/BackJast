import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryStatus, PaymentStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class AdminOrdersQueryDto {
  @ApiPropertyOptional({
    example: '#JST-98440',
    description:
      'Busca por código de la orden (id completo o sus primeros caracteres, con o sin `#JST-`; también id del pago o del envío), ' +
      'correo o celular del comprador o de la tienda, o nombre de la tienda.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: DeliveryStatus, description: 'Estado de entrega de la orden' })
  @IsOptional()
  @IsEnum(DeliveryStatus)
  status?: DeliveryStatus;

  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  paymentStatus?: PaymentStatus;

  @ApiPropertyOptional({ type: Boolean, description: 'true = solo órdenes cuyo pago a la tienda falló (rechazo, sin cuenta o error de la pasarela)' })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value))
  @IsBoolean()
  payoutFailed?: boolean;

  @ApiPropertyOptional({ description: 'SellerProfile.id de la tienda' })
  @IsOptional()
  @IsString()
  sellerId?: string;

  @ApiPropertyOptional({ description: 'BuyerProfile.id o User.id del comprador' })
  @IsOptional()
  @IsString()
  buyerId?: string;

  @ApiPropertyOptional({ example: '2026-10-01', description: 'Creada desde (YYYY-MM-DD = 00:00 hora de Bolivia)' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-10-31', description: 'Creada hasta (YYYY-MM-DD = 23:59 hora de Bolivia)' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ example: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminProductReasonDto {
  @ApiProperty({ example: 'Las fotos infringen las reglas de publicación', description: 'Motivo (se envía a la tienda y queda en la auditoría)', minLength: 5, maxLength: 500 })
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  @MaxLength(500)
  reason: string;
}

export class AdminProductStatusDto extends AdminProductReasonDto {
  @ApiProperty({ enum: ['BANNED', 'ACTIVE'], example: 'BANNED', description: 'BANNED = bajar la publicación; ACTIVE = restituirla' })
  @IsIn(['BANNED', 'ACTIVE'])
  status: 'BANNED' | 'ACTIVE';
}
