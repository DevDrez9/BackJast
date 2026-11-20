import { IsNotEmpty, IsString, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** Enviar `productId` (comprador) **o** `orderId` (tienda de esa orden). */
export class CreateChatSessionDto {
  @ApiPropertyOptional({ example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70', description: 'Comprador: producto sobre el que consulta' })
  @ValidateIf((o: CreateChatSessionDto) => !o.orderId)
  @IsString()
  @IsNotEmpty({ message: 'Envía productId (comprador) u orderId (tienda)' })
  productId?: string;

  @ApiPropertyOptional({
    example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70',
    description: 'Tienda (dueño o encargado): orden pagada de una venta suya. Abre o recupera el chat con el comprador de esa orden',
  })
  @ValidateIf((o: CreateChatSessionDto) => !o.productId)
  @IsString()
  @IsNotEmpty({ message: 'Envía productId (comprador) u orderId (tienda)' })
  orderId?: string;
}
