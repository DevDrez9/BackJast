import { IsBoolean, IsEnum, IsOptional, IsNumber, IsString, MaxLength, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export enum ResolutionAction {
  REFUND_BUYER = 'REFUND_BUYER',
  PARTIAL_REFUND = 'PARTIAL_REFUND',
  RELEASE_TO_SELLER = 'RELEASE_TO_SELLER',
  REMOVE_REVIEW = 'REMOVE_REVIEW',
  DISMISS = 'DISMISS',
}

export class ResolveTicketDto {
  @ApiProperty({
    enum: ResolutionAction,
    required: false,
    description:
      'ORDER: REFUND_BUYER (reembolso total, orden→REFUNDED) · PARTIAL_REFUND (requiere amountToRefund; el resto se libera al vendedor) · RELEASE_TO_SELLER. ' +
      'REVIEW: REMOVE_REVIEW (oculta la reseña). DISMISS u omitido: solo cierra el ticket como RESOLVED',
  })
  @IsEnum(ResolutionAction)
  @IsOptional()
  resolutionAction?: ResolutionAction;

  @ApiProperty({ required: false, example: 150.5, description: 'Monto en Bs a devolver (solo PARTIAL_REFUND). Debe ser > 0 y < totalAmount de la orden' })
  @IsNumber()
  @Min(0.01)
  @IsOptional()
  amountToRefund?: number;

  @ApiProperty({
    required: false,
    default: false,
    description:
      'Solo REFUND_BUYER: devolver también el costo de envío (delivery + recargo interciudad) del envío de la orden. ' +
      'Se devuelve una sola vez por envío y nunca si el envío fue entregado (p. ej. entrega fallida o devuelto a la tienda).',
  })
  @IsBoolean()
  @IsOptional()
  refundDeliveryFee?: boolean;

  @ApiProperty({ required: false, example: 'Producto dañado según fotos del comprador', maxLength: 1000, description: 'Nota de resolución visible para el usuario en «Mis tickets»' })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  resolutionNote?: string;
}
