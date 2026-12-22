import { NormalizeEmail } from '../../common/decorators/email.decorator';
import { Allow, IsEmail, IsNotEmpty, IsString, Matches, MinLength, ValidateIf } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Misma regla de contraseña que el registro (RegisterDto). */
export const PASSWORD_REGEX = /((?=.*\d)|(?=.*\W+))(?![.\n])(?=.*[A-Z])(?=.*[a-z]).*$/;
export const PASSWORD_RULE_MESSAGE = 'La contraseña debe contener mayúsculas, minúsculas, y al menos un número o símbolo';

export class ChangePasswordDto {
  @ApiProperty({ example: 'Password123!', description: 'Contraseña actual' })
  @IsString()
  @IsNotEmpty({ message: 'La contraseña actual es obligatoria' })
  currentPassword: string;

  @ApiProperty({ example: 'NuevaPassword123!', minLength: 8, description: 'Mismas reglas que en el registro' })
  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres' })
  @Matches(PASSWORD_REGEX, { message: PASSWORD_RULE_MESSAGE })
  newPassword: string;
}

export class ForgotPasswordDto {
  @ApiProperty({required:false}) @Allow() phone?:string;
  @ApiProperty({ example: 'user@market.com' })
  @NormalizeEmail()
  @IsEmail({}, { message: 'Debe ser un correo electrónico válido' })
  email: string;
}

export class ResetPasswordDto {
  @ApiProperty({
    required: false,
    example: 'eyJhbGciOi...',
    description: 'Token recibido en el link del email (?token=...). Vence en 15 min. Alternativa: `email` + `code`',
  })
  @ValidateIf((o: ResetPasswordDto) => !o.email && !o.code)
  @IsString()
  @IsNotEmpty({ message: 'El token es obligatorio' })
  token?: string;

  @ApiProperty({ required: false, example: 'user@market.com', description: 'Correo de la cuenta (junto con `code`, sin `token`)' })
  @ValidateIf((o: ResetPasswordDto) => !o.token)
  @NormalizeEmail()
  @IsEmail({}, { message: 'Debe ser un correo electrónico válido' })
  email?: string;

  @ApiProperty({ required: false, example: '123456', description: 'Código de 6 dígitos del correo de recuperación (junto con `email`, sin `token`). Vence en 15 min, 5 intentos' })
  @ValidateIf((o: ResetPasswordDto) => !o.token)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código debe tener 6 dígitos' })
  code?: string;

  @ApiProperty({ example: 'NuevaPassword123!', minLength: 8, description: 'Mismas reglas que en el registro' })
  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres' })
  @Matches(PASSWORD_REGEX, { message: PASSWORD_RULE_MESSAGE })
  password: string;
}
