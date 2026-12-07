import { IsBoolean, IsEmail, IsNotEmpty, IsString, MinLength, MaxLength, IsOptional, IsPhoneNumber, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { NormalizePhone } from '../../common/decorators/phone.decorator';

export class RegisterDto {
  @ApiProperty({ required: false, description: 'Aceptación de los términos y condiciones, incluida la autorización de uso de imagen de la cláusula 7 de la versión 1.1' })
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;

  @ApiProperty({ required: false, description: 'Aceptación de la política de privacidad' })
  @IsOptional()
  @IsBoolean()
  acceptPrivacy?: boolean;

  @ApiProperty({
    required: false,
    deprecated: true,
    description: 'Campo obsoleto. Si se envía, el registro ignora su valor.',
  })
  @IsOptional()
  @IsBoolean()
  imageUseConsent?: boolean;

  @ApiProperty({ example: 'user@market.com' })
  @IsEmail({}, { message: 'Debe ser un correo electrónico válido' })
  email: string;

  @ApiProperty({
    example: 'Daniela Rojas',
    required: false,
    minLength: 2,
    maxLength: 60,
    description: 'Nombre visible (chat, reseñas, órdenes). Opcional: si no se envía se deriva del correo y se puede editar con PATCH /users/me',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  displayName?: string;

  @ApiProperty({ example: '+59177777777', description: 'Celular (es el usuario para el login). Acepta "70000002" o "+591 7000-0002": se guarda como +591XXXXXXXX' })
  @NormalizePhone()
  @IsString()
  @IsNotEmpty({ message: 'El celular es obligatorio' })
  @IsPhoneNumber(undefined, { message: 'Formato de número telefónico inválido' })
  phone: string;

  @ApiProperty({ example: 'Password123!', minLength: 8, description: 'Mínimo 8 caracteres, con mayúscula, minúscula y al menos un número o símbolo' })
  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres' })
  @Matches(/((?=.*\d)|(?=.*\W+))(?![.\n])(?=.*[A-Z])(?=.*[a-z]).*$/, { message: 'La contraseña debe contener mayúsculas, minúsculas, y al menos un número o símbolo' })
  password: string;

  // El CI es obligatorio para iniciar el KYC si se registra como SELLER, 
  // o se puede exigir para todos los usuarios.
  @ApiProperty({ example: '1234567', required: false, description: 'Carnet de identidad. Si se envía, la cuenta se crea con roles BUYER + SELLER y una tienda con nombre provisional' })
  @IsString()
  @IsOptional()
  ci?: string;
}
