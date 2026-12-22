import { Controller, Post, Body, HttpCode, HttpStatus, UseInterceptors, UploadedFile, BadRequestException, UseGuards, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { TwoFactorTokenDto } from './dto/two-factor.dto';
import { ChangePasswordDto, ForgotPasswordDto, ResetPasswordDto } from './dto/password-recovery.dto';
import { ApiTags, ApiBody, ApiConsumes, ApiOkResponse, ApiCreatedResponse, ApiExtraModels, getSchemaPath } from '@nestjs/swagger';
import {
  ApiEndpoint,
  JWT_401_MESSAGES,
  AuthResponseDto,
  TwoFactorRequiredDto,
  TwoFactorSecretDto,
  KycUploadResponseDto,
  MessageResponseDto,
  KycUploadBody,
} from '../swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiEndpoint({
    summary: 'Registrar usuario (comprador, o comprador + vendedor si envía ci)',
    description:
      'Crea el User con su BuyerProfile (rol BUYER). Si se manda `ci`, agrega el rol SELLER y crea un SellerProfile con ' +
      'nombre provisional `Tienda-<timestamp>`, plan PARTICULAR y kycStatus UNVERIFIED.\n\n' +
      'Devuelve directamente la sesión (no hace falta llamar a /auth/login después).',
    validation: true,
    errors: {
      400: ['Debes aceptar los términos y condiciones', 'Debes aceptar la política de privacidad'],
      409: 'El correo electrónico, celular o carnet de identidad ya están registrados',
    },
  })
  @ApiCreatedResponse({ type: AuthResponseDto })
  register(@Body() registerDto: RegisterDto, @Req() request: Request) {
    return this.authService.register(registerDto, {
      ip: request.ip,
      userAgent: request.get('user-agent'),
    });
  }

  @Throttle({ default: { limit: 20, ttl: 60000 } }) // 20 intentos de login por minuto por IP (WiFi compartido en eventos)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: 'Iniciar sesión con celular + contraseña',
    description:
      'La respuesta 200 tiene UNA de dos formas:\n\n' +
      '1. `{ accessToken, user }` → sesión lista.\n' +
      '2. `{ message: "2FA required", tempToken }` → el usuario tiene 2FA: pedir el código de 6 dígitos y llamar a ' +
      '`POST /auth/2fa/verify` con `Authorization: Bearer <tempToken>`.\n\n' +
      'Tras 5 contraseñas incorrectas seguidas la cuenta se bloquea 15 minutos.',
    validation: true,
    throttle: '5 solicitudes / minuto',
    errors: {
      401: [
        'Credenciales inválidas',
        'Cuenta bloqueada. Intente de nuevo más tarde.',
        'Tu cuenta está suspendida o fue eliminada. Contacta a soporte.',
      ],
    },
  })
  @ApiExtraModels(AuthResponseDto, TwoFactorRequiredDto)
  @ApiOkResponse({
    description: 'Sesión iniciada, o 2FA requerido',
    schema: { oneOf: [{ $ref: getSchemaPath(AuthResponseDto) }, { $ref: getSchemaPath(TwoFactorRequiredDto) }] },
  })
  login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  @Throttle({ default: { limit: 3, ttl: 3600000 } }) // 3 intentos de KYC por hora
  @Post('kyc/upload')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiEndpoint({
    summary: 'Subir foto del carnet para KYC (vendedor)',
    description:
      '`multipart/form-data` con `file` (imagen) y `ci`. Guarda la foto, pone kycStatus=PENDING y encola un OCR en segundo plano ' +
      'que busca el número de CI en la imagen. Si el OCR falla 3 veces el estado pasa a MANUAL_REVIEW.\n\n' +
      'La aprobación final (APPROVED / REJECTED) la hace un ADMIN con `PATCH /admin/kyc/:sellerId`; el vendedor recibe una notificación. ' +
      'Publicar productos exige kycStatus=APPROVED solo si sellerIdentityRequired es true.',
    auth: ['SELLER'],
    throttle: '3 solicitudes / hora',
    errors: {
      400: ['El archivo es obligatorio', 'El CI es obligatorio en el body'],
      413: 'File too large',
      500: ['Error al subir el archivo', 'Internal server error'],
    },
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: KycUploadBody })
  @ApiCreatedResponse({ type: KycUploadResponseDto })
  async uploadKyc(
    @UploadedFile() file: Express.Multer.File,
    @Body('ci') ci: string,
    @CurrentUser() user: any,
  ) {
    if (!ci) throw new BadRequestException('El CI es obligatorio en el body');
    if (await this.authService.saveCiIfOptional(user.userId, ci)) {
      return { message: 'No se requiere verificación de identidad', userId: user.userId };
    }
    if (!file) throw new BadRequestException('El archivo es obligatorio');

    // Guardar imagen y estado como PENDING
    const url = await this.authService.uploadKycToStorage(file, ci, user.userId);
    await this.authService.updateUserKyc(user.userId, url, ci);

    // Enviar a cola de OCR
    await this.authService.enqueueKycVerify(user.userId, ci, file.buffer);

    return { message: 'KYC en proceso de verificación (Pendiente)', userId: user.userId };
  }

  @Post('2fa/generate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Generar secreto 2FA y QR (vendedor)',
    description:
      'Paso 1 para activar 2FA: mostrar `qrCode` (data URL, va directo en el src de una imagen) para escanearlo con la app autenticadora; ' +
      'luego confirmar con `POST /auth/2fa/enable`. Si el 2FA ya está activo hay que desactivarlo primero (`POST /auth/2fa/disable`).',
    auth: ['SELLER'],
    errors: { 400: 'El 2FA ya está activo. Desactívalo antes de generar un nuevo secreto.' },
  })
  @ApiCreatedResponse({ type: TwoFactorSecretDto })
  async generate2FA(@CurrentUser() user: any) {
    return this.authService.generate2faSecret(user.userId, user.email);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('2fa/enable')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Activar 2FA confirmando un código (vendedor)',
    description: 'Paso 2. A partir de aquí /auth/login devolverá `tempToken` y exigirá el código.',
    auth: ['SELLER'],
    throttle: '5 solicitudes / minuto',
    validation: true,
    customAuthErrors: [...JWT_401_MESSAGES, 'Debe generar el secreto primero', 'Código 2FA inválido'],
  })
  @ApiCreatedResponse({ type: MessageResponseDto, example: { message: '2FA activado exitosamente' } })
  async enable2FA(@CurrentUser() user: any, @Body() dto: TwoFactorTokenDto) {
    return this.authService.enable2fa(user.userId, dto.token);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('2fa/disable')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER)
  @ApiEndpoint({
    summary: 'Desactivar 2FA (vendedor)',
    description: 'Requiere un código válido de la app autenticadora. Borra el secreto: para volver a activarlo hay que repetir generate + enable.',
    auth: ['SELLER'],
    validation: true,
    throttle: '5 solicitudes / minuto',
    errors: { 400: 'El 2FA no está activo' },
    customAuthErrors: [...JWT_401_MESSAGES, 'Código 2FA inválido'],
  })
  @ApiCreatedResponse({ type: MessageResponseDto, example: { message: '2FA desactivado' } })
  async disable2FA(@CurrentUser() user: any, @Body() dto: TwoFactorTokenDto) {
    return this.authService.disable2fa(user.userId, dto.token);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('2fa/verify')
  @UseGuards(AuthGuard('jwt-2fa'))
  @ApiEndpoint({
    summary: 'Completar el login con el código 2FA',
    accessNote: '`Authorization: Bearer <tempToken>` (el devuelto por /auth/login, válido 5 min) — NO el accessToken.',
    auth: true,
    throttle: '5 solicitudes / minuto',
    validation: true,
    customAuthErrors: ['Unauthorized', 'Usuario bloqueado o inexistente', 'Se esperaba un token temporal de 2FA', '2FA no está habilitado', 'Código 2FA inválido'],
  })
  @ApiCreatedResponse({ type: AuthResponseDto })
  async verify2FA(@CurrentUser() user: any, @Body() dto: TwoFactorTokenDto) {
    return this.authService.verify2fa(user.userId, dto.token);
  }

  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @Post('forgot-password')
  @ApiEndpoint({
    summary: 'Solicitar email de recuperación de contraseña (enlace + código de 6 dígitos)',
    description:
      'Responde siempre el mismo mensaje, exista o no el email (evita enumeración de usuarios). Si envías phone, debe coincidir con el celular de la misma cuenta. El correo trae:\n\n' +
      '- un **código de 6 dígitos** para restablecer desde la app: `POST /auth/reset-password { email, code, password }`;\n' +
      '- el link `FRONTEND_URL/reset-password?token=<jwt>` (web): `POST /auth/reset-password { token, password }`.\n\n' +
      'Ambos vencen en 15 minutos. Pedir otro correo anula el código anterior.',
    validation: true,
    throttle: '3 solicitudes / minuto',
  })
  @ApiCreatedResponse({ type: MessageResponseDto, example: { message: 'Si el correo existe, se enviará un enlace de recuperación' } })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return dto.phone === undefined ? this.authService.forgotPassword(dto.email) : this.authService.forgotPassword(dto.email, dto.phone);
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiEndpoint({
    summary: 'Cambiar mi contraseña (con sesión iniciada)',
    description:
      'Pide la contraseña actual. La nueva sigue las mismas reglas que el registro. ' +
      'El token actual sigue siendo válido hasta que venza (no hay revocación de JWT); por seguridad el front puede pedir iniciar sesión de nuevo.',
    auth: true,
    validation: true,
    throttle: '5 solicitudes / minuto',
    errors: {
      400: 'La nueva contraseña debe ser distinta de la actual',
      401: 'La contraseña actual no es correcta',
      404: 'Usuario no encontrado',
    },
  })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Contraseña actualizada' } })
  async changePassword(@CurrentUser() user: any, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(user.userId, dto.currentPassword, dto.newPassword);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('reset-password')
  @ApiEndpoint({
    summary: 'Restablecer contraseña (token del enlace o correo + código)',
    description:
      'Dos formas: `{ token, password }` (enlace del correo) o `{ email, code, password }` (código de 6 dígitos del mismo correo; 5 intentos). ' +
      'También desbloquea la cuenta (resetea los intentos fallidos de login) y **cierra las sesiones abiertas** en otros dispositivos.',
    validation: true,
    throttle: '10 solicitudes / minuto',
    errors: {
      400: 'Envía el token del enlace o el correo y el código',
      401: ['Token inválido o expirado', 'Código inválido o vencido', 'Demasiados intentos. Pide un código nuevo.'],
    },
  })
  @ApiCreatedResponse({ type: MessageResponseDto, example: { message: 'Contraseña actualizada exitosamente' } })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.password, dto.email, dto.code);
  }
}
