import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Envío por REST (respaldo cuando el socket está caído). */
export class SendMessageBodyDto {
  @ApiProperty({ example: 'Hola, ¿tienen talla M?', maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000, { message: 'El mensaje no puede superar los 2000 caracteres' })
  content: string;

  @ApiPropertyOptional({ description: 'Solicita el QR vigente de la tienda al enviar un mensaje del comprador desde un live' })
  @IsOptional()
  @IsBoolean()
  fromLiveClaim?: boolean;
}

export class SendMessageDto extends SendMessageBodyDto {
  @IsString()
  @IsNotEmpty()
  chatSessionId: string;
}
