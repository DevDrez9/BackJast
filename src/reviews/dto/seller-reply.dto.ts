import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SellerReplyDto {
  @ApiProperty({ example: 'Gracias por tu compra, lamentamos el inconveniente...', maxLength: 1000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000, { message: 'La respuesta no puede superar los 1000 caracteres' })
  reply: string;
}
