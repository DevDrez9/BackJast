import { IsString, IsNotEmpty, IsObject, IsOptional, IsNumber } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class WebhookPaymentDto {
  @ApiProperty({ example: 'QR_PAYMENT_COMPLETED', description: 'QR_PAYMENT_COMPLETED | PAYOUT_ACCEPTED | PAYOUT_REJECTED (otros se ignoran)' })
  @IsString()
  @IsNotEmpty()
  eventType: string;

  @ApiProperty({ example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70', description: 'Pago QR: id del PaymentIntent (checkout o destacado) o transactionId de la suscripción. Payout: `payout-{orderId}` (intento 1) o `payout-{orderId}-r{n}` (reintento tras un rechazo)' })
  @IsString()
  @IsNotEmpty()
  transactionId: string;

  @ApiProperty({ example: 'BNB-REF-0001' })
  @IsString()
  @IsNotEmpty()
  bankReference: string;

  @ApiProperty({ example: 'EXITO', description: 'Para QR_PAYMENT_COMPLETED solo se procesa si es "EXITO"' })
  @IsString()
  @IsNotEmpty()
  status: string;

  @ApiPropertyOptional({ type: Object, example: {} })
  @IsOptional()
  @IsObject()
  details?: Record<string, any>;

  @ApiProperty({ example: 11001, description: 'Debe coincidir EXACTAMENTE con totalAmount del PaymentIntent / costo del plan; si no, se ignora' })
  @IsNotEmpty()
  @IsNumber()
  amount: number;
}
