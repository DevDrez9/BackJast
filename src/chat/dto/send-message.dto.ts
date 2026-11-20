import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Envío por REST (respaldo cuando el socket está caído). */
export class SendMessageBodyDto {
  @ApiProperty({ example: 'Hola, ¿tienen talla M?', maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000, { message: 'El mensaje no puede superar los 2000 caracteres' })
  content: string;
}

export class SendMessageDto {
  @IsString()
  @IsNotEmpty()
  chatSessionId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000, { message: 'El mensaje no puede superar los 2000 caracteres' })
  content: string;
}
