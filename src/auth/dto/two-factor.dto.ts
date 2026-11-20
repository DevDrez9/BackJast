import { IsNotEmpty, IsString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class TwoFactorTokenDto {
  @ApiProperty({ example: '123456', description: 'Código de 6 dígitos de la app autenticadora (Google Authenticator, Authy…)' })
  @IsString()
  @IsNotEmpty({ message: 'Se requiere el token 2FA' })
  @Matches(/^\d{6}$/, { message: 'El código 2FA debe tener 6 dígitos' })
  token: string;
}
