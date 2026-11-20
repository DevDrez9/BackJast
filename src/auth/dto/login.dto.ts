import { IsString, MinLength, IsPhoneNumber } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { NormalizePhone } from '../../common/decorators/phone.decorator';

export class LoginDto {
  @ApiProperty({ example: '+59170000002', description: 'El login es por celular, no por email. Acepta "70000002", "+591 7000-0002", etc.: se normaliza a +591XXXXXXXX' })
  @NormalizePhone()
  @IsString()
  @IsPhoneNumber(undefined, { message: 'Formato de número telefónico inválido' })
  phone: string;

  @ApiProperty({ example: 'Jota12345!' })
  @IsString()
  @MinLength(6, { message: 'La contraseña debe tener al menos 6 caracteres' })
  password: string;
}
