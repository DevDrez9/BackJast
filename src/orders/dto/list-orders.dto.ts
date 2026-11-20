import { IsBoolean, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { DeliveryType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** Paginación opcional de los listados de órdenes. Sin parámetros se devuelve todo. */
export class ListOrdersQueryDto {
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

/** Filtros de "Mis ventas". */
export class ListSalesQueryDto extends ListOrdersQueryDto {
  @ApiPropertyOptional({ enum: DeliveryType, description: 'Solo ventas con este tipo de delivery (p. ej. `PRIORITY` para atender primero los prioritarios)' })
  @IsOptional()
  @IsEnum(DeliveryType)
  deliveryType?: DeliveryType;

  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description:
      'Por defecto solo vienen las ventas COBRADAS (el QR se pagó: `paidAt` no es null). ' +
      '`true` incluye también las que nunca se pagaron (QR pendiente, vencido o cancelado), marcadas con `paidAt: null`.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeUnpaid?: boolean;
}
