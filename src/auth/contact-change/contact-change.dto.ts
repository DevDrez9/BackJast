import { NormalizeEmail } from '../../common/decorators/email.decorator';
import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsAccountPhone, NormalizePhone } from '../../common/decorators/phone.decorator';

export class RequestContactChangeDto {
  @ApiPropertyOptional({ example: 'nuevo@correo.com', deprecated: true, description: 'El correo no se puede cambiar: si se envía, responde 400' })
  @IsOptional()
  @NormalizeEmail()
  @IsEmail({}, { message: 'Debe ser un correo electrónico válido' })
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ example: '+59171234567', description: 'Celular nuevo (es el usuario del login). Acepta "70000002" o "+591 7000-0002": se guarda como +591XXXXXXXX' })
  @IsOptional()
  @NormalizePhone()
  @IsString()
  @IsAccountPhone()
  phone?: string;

  @ApiProperty({ example: 'Password123!', description: 'Contraseña actual' })
  @IsString()
  @IsNotEmpty({ message: 'La contraseña actual es obligatoria' })
  currentPassword: string;
}

export class ConfirmContactChangeDto {
  @ApiProperty({ example: '123456', description: 'Código de 6 dígitos recibido' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código debe tener 6 dígitos' })
  code: string;
}
