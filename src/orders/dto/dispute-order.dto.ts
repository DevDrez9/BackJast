import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class DisputeOrderDto {
  @ApiProperty({ example: 'El producto nunca llegó', maxLength: 1000, description: 'Motivo de la disputa (se le quitan etiquetas HTML)' })
  @IsString()
  @IsNotEmpty({ message: 'El motivo de la disputa es obligatorio' })
  @MaxLength(1000, { message: 'El motivo no puede superar los 1000 caracteres' })
  reason: string;
}
