import { IsEnum, IsOptional, IsUUID, Matches, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryType } from '@prisma/client';

export const DELIVERY_TYPE_DESCRIPTION =
  'Tipo de delivery para todos los envíos del checkout. `STANDARD` (por defecto) o `PRIORITY`: tarifa propia más alta, ' +
  'solo para envíos dentro de la misma ciudad/zona de reparto y en ciudades donde el admin la configuró. ' +
  'Los repartidores ven los prioritarios primero. Usar `deliveryOptions` de la cotización para mostrar ambos precios.';

export const RECEPTION_DESCRIPTION =
  'Horario en que el comprador puede recibir (hora de Bolivia, HH:mm). Si no se envía se usa el de la dirección. ' +
  'El delivery estándar se reparte en la tarde (por defecto 14:00–19:00): el horario debe coincidir al menos 1 h. Enviar ambos null = cualquier hora.';

/** Horario de recepción opcional del checkout (reemplaza al de la dirección). */
export class ReceptionWindowInput {
  @ApiPropertyOptional({ example: '15:00', nullable: true, description: RECEPTION_DESCRIPTION })
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\d{2}:\d{2}$/, { message: 'receptionFrom debe tener el formato HH:mm' })
  receptionFrom?: string | null;

  @ApiPropertyOptional({ example: '18:00', nullable: true })
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\d{2}:\d{2}$/, { message: 'receptionTo debe tener el formato HH:mm' })
  receptionTo?: string | null;
}

export class CheckoutCartDto extends ReceptionWindowInput {
  @ApiPropertyOptional({ description: 'BuyerAddress.id (GET /users/me/addresses). Todo el carrito se paga con un solo QR (productos + envío).' })
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional({ enum: DeliveryType, default: DeliveryType.STANDARD, description: DELIVERY_TYPE_DESCRIPTION })
  @IsOptional()
  @IsEnum(DeliveryType)
  deliveryType?: DeliveryType;
}
