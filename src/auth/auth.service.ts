import {normalizePhone} from '../common/utils/phone.util';
import { isExpiredSuspension } from './jwt.strategy';
import { Injectable, UnauthorizedException, BadRequestException, Inject, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import * as bcrypt from 'bcrypt';
import { ConsentType, Prisma, Role } from '@prisma/client';
import { LEGAL_VERSIONS } from '../legal/legal-versions';
import { resolveDisplayName } from '../users/display-name.util';
import * as speakeasy from 'speakeasy';
import * as qrcode from 'qrcode';
import { InjectQueue } from '@nestjs/bull';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { generateVerificationCode, hashVerificationCode, verificationCodeMatches } from '../common/utils/verification-code.util';
import { revocationInstant } from './token-revocation.util';
import type { Queue } from 'bull';

export const FORGOT_PASSWORD_MESSAGE = 'Si el correo existe, se enviará un enlace de recuperación';
export const RESET_CODE_INVALID = 'Código inválido o vencido';
export const RESET_CODE_TOO_MANY = 'Demasiados intentos. Pide un código nuevo.';
const RESET_SCOPE = 'password-reset';
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const RESET_CODE_MAX_ATTEMPTS = 5;

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private storageService: StorageService,
    private notificationsService: NotificationsService,
    @InjectQueue('kyc') private kycQueue: Queue,
    @Optional() private prisma?: PrismaService,
    @Optional() @Inject(CACHE_MANAGER) private cacheManager?: Cache,
  ) {}

  saveCiIfOptional(userId: string, ci: string) {
    return this.usersService.saveCiIfOptional(userId, ci);
  }

  async enqueueKycVerify(userId: string, ci: string, imageBuffer: Buffer): Promise<void> {
    await this.kycQueue.add('verify-ocr', {
      userId,
      ci,
      imageBufferBase64: imageBuffer.toString('base64'),
    });
  }

  async handleKycFailure(userId: string) {
    return this.usersService.handleKycFailure(userId);
  }

  async uploadKycToStorage(file: Express.Multer.File, ci: string, userId: string): Promise<string> {
    const profile = await this.usersService.findSellerProfile(userId);
    if (profile?.kycPhotoUrl) {
      // Borrar foto anterior para evitar dejar huérfanos
      await this.storageService.deleteFile(profile.kycPhotoUrl);
    }
    // context: kyc
    return this.storageService.uploadFile(file, 'kyc');
  }

  async updateUserKyc(userId: string, url: string, ci: string) {
    return this.usersService.updateKycStatus(userId, url, ci);
  }

  async register(registerDto: RegisterDto, metadata?: { ip?: string; userAgent?: string }) {
    if (registerDto.acceptTerms === false) {
      throw new BadRequestException('Debes aceptar los términos y condiciones');
    }
    if (registerDto.acceptPrivacy === false) {
      throw new BadRequestException('Debes aceptar la política de privacidad');
    }

    const consentData = {
      granted: true,
      ip: metadata?.ip,
      userAgent: metadata?.userAgent?.slice(0, 300),
    };
    const consents: Prisma.UserConsentCreateManyUserInput[] = [
      {
        ...consentData,
        type: ConsentType.TERMS,
        version: LEGAL_VERSIONS.TERMS,
        source: registerDto.acceptTerms === true ? 'register' : 'register_legacy',
      },
      {
        ...consentData,
        type: ConsentType.PRIVACY,
        version: LEGAL_VERSIONS.PRIVACY,
        source: registerDto.acceptPrivacy === true ? 'register' : 'register_legacy',
      },
    ];
    if (registerDto.acceptTerms === true && registerDto.acceptPrivacy === true) {
      consents.push({
        ...consentData,
        type: ConsentType.IMAGE_USE,
        version: LEGAL_VERSIONS.IMAGE_USE,
        source: 'register',
      });
    }

    const roles: Role[] = [Role.BUYER];
    if (registerDto.ci) {
      roles.push(Role.SELLER);
    }

    const user = await this.usersService.createUser({
      email: registerDto.email,
      displayName: registerDto.displayName,
      phone: registerDto.phone,
      passwordHash: registerDto.password, // el hash se hace en el UsersService
      roles: roles,
      consents: { createMany: { data: consents } },
    }, registerDto.ci);

    return this.generateTokenResponse(user);
  }

  async login(loginDto: LoginDto) {
    const user = await this.usersService.findByPhone(loginDto.phone);
    if (!user) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    // Check lockout
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException(`Cuenta bloqueada. Intente de nuevo más tarde.`);
    }

    const isPasswordValid = await bcrypt.compare(loginDto.password, user.passwordHash);
    if (!isPasswordValid) {
      await this.usersService.incrementFailedLogin(user.id);
      throw new UnauthorizedException('Credenciales inválidas');
    }

    // Contraseña correcta pero cuenta no activa (baneada, suspendida o
    // eliminada): no se emite token. Se valida DESPUÉS de la contraseña para
    // no revelar el estado de cuentas ajenas.
    if (user.deletedAt || (user.status !== 'ACTIVE' && !isExpiredSuspension(user))) {
      throw new UnauthorizedException('Tu cuenta está suspendida o fue eliminada. Contacta a soporte.');
    }

    // Reset failed logins on success
    if (user.failedLoginAttempts > 0) {
      await this.usersService.resetFailedLogin(user.id);
    }

    if (user.isTwoFactorEnabled) {
      // Return a temporary token for 2FA verification
      const payload = { sub: user.id, temp: true };
      return {
        message: '2FA required',
        tempToken: this.jwtService.sign(payload, { expiresIn: '5m' }),
      };
    }

    return this.generateTokenResponse(user);
  }

  async verify2fa(userId: string, token: string) {
    const user = await this.usersService.findById(userId);
    if (!user || !user.isTwoFactorEnabled || !user.twoFactorSecret) {
      throw new UnauthorizedException('2FA no está habilitado');
    }

    const isValid = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token,
      window: 1,
    });

    if (!isValid) {
      throw new UnauthorizedException('Código 2FA inválido');
    }

    return this.generateTokenResponse(user);
  }

  async generate2faSecret(userId: string, email: string) {
    const current = await this.usersService.findById(userId);
    if (current?.isTwoFactorEnabled) {
      // Regenerar con 2FA activo dejaba la app autenticadora del usuario inservible
      throw new BadRequestException('El 2FA ya está activo. Desactívalo antes de generar un nuevo secreto.');
    }
    const secretInfo = speakeasy.generateSecret({ name: `BackMarket (${email})` });
    const secret = secretInfo.base32;
    const otpauthUrl = secretInfo.otpauth_url || '';
    await this.usersService.update2faSecret(userId, secret);
    const qrCode = await qrcode.toDataURL(otpauthUrl);
    return { secret, qrCode };
  }

  async enable2fa(userId: string, token: string) {
    const user = await this.usersService.findById(userId);
    if (!user || !user.twoFactorSecret) {
      throw new UnauthorizedException('Debe generar el secreto primero');
    }
    
    const isValid = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token,
      window: 1,
    });

    if (!isValid) {
      throw new UnauthorizedException('Código 2FA inválido');
    }

    await this.usersService.enable2fa(userId);
    return { message: '2FA activado exitosamente' };
  }

  async disable2fa(userId: string, token: string) {
    const user = await this.usersService.findById(userId);
    if (!user || !user.isTwoFactorEnabled || !user.twoFactorSecret) {
      throw new BadRequestException('El 2FA no está activo');
    }
    const isValid = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token,
      window: 1,
    });
    if (!isValid) {
      throw new UnauthorizedException('Código 2FA inválido');
    }
    await this.usersService.disable2fa(userId);
    return { message: '2FA desactivado' };
  }

  async forgotPassword(email: string, phone?: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user || user.deletedAt || (phone !== undefined && (typeof phone !== "string" || !phone.trim() || !user.phone || normalizePhone(phone) !== normalizePhone(user.phone)))) {
      // Avoid user enumeration
      return { message: FORGOT_PASSWORD_MESSAGE };
    }

    const payload = { sub: user.id, reset: true };
    const token = this.jwtService.sign(payload, { expiresIn: '15m' });

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const resetUrl = `${frontendUrl}/reset-password?token=${token}`;

    // Código de 6 dígitos para restablecer desde la app (sin abrir el enlace)
    const code = await this.createResetCode(user.id);

    const emailSubject = 'Recuperación de contraseña - Jast';
    const codeText = code ? `Tu código para restablecer la contraseña desde la app es: ${code}\n\n` : '';
    const emailText = `Hola,\n\nHemos recibido una solicitud para restablecer tu contraseña.\n\n${codeText}También puedes abrir este enlace para crear una nueva contraseña:\n\n${resetUrl}\n\nEl código y el enlace vencen en 15 minutos.\nSi no solicitaste este cambio, puedes ignorar este mensaje.\n\nSaludos,\nEl equipo de Jast`;
    const codeHtml = code
      ? `<p>Tu código para restablecer la contraseña desde la app es:</p><p style="font-size:28px;letter-spacing:6px;font-weight:bold">${code}</p><p>También puedes abrir este enlace:</p>`
      : `<p>Haz clic en el siguiente enlace para crear una nueva contraseña:</p>`;
    const emailHtml = `
      <p>Hola,</p>
      <p>Hemos recibido una solicitud para restablecer tu contraseña.</p>
      ${codeHtml}
      <p><a href="${resetUrl}">${resetUrl}</a></p>
      <p>El código y el enlace vencen en 15 minutos.</p>
      <p>Si no solicitaste este cambio, puedes ignorar este mensaje.</p>
      <br>
      <p>Saludos,<br>El equipo de Jast</p>
    `;

    await this.notificationsService.enqueueEmail(user.email, emailSubject, emailText, emailHtml);

    return { message: FORGOT_PASSWORD_MESSAGE };
  }

  /** Crea el código de 6 dígitos (anula los anteriores sin usar). null si no hay base disponible. */
  private async createResetCode(userId: string): Promise<string | null> {
    if (!this.prisma) return null;
    const id = randomUUID();
    const code = generateVerificationCode();
    await this.prisma.$transaction([
      this.prisma.passwordResetCode.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.prisma.passwordResetCode.create({
        data: {
          id,
          userId,
          codeHash: hashVerificationCode(RESET_SCOPE, id, code),
          expiresAt: new Date(Date.now() + RESET_CODE_TTL_MS),
        },
      }),
    ]);
    return code;
  }

  /**
   * Restablece la contraseña con el token del enlace del correo o con
   * correo + código de 6 dígitos. Desbloquea la cuenta y cierra las sesiones
   * abiertas (los JWT anteriores dejan de valer).
   */
  async resetPassword(token: string | undefined, newPassword: string, email?: string, code?: string) {
    if (token) {
      let payload: any;
      try {
        payload = this.jwtService.verify(token);
      } catch {
        throw new UnauthorizedException('Token inválido o expirado');
      }
      if (!payload?.reset) throw new UnauthorizedException('Token inválido o expirado');
      await this.usersService.updatePassword(payload.sub, newPassword);
      await this.revokeSessions(payload.sub);
      return { message: 'Contraseña actualizada exitosamente' };
    }

    if (!email || !code || !this.prisma) {
      throw new BadRequestException('Envía el token del enlace o el correo y el código');
    }
    const user = await this.usersService.findByEmail(email.trim());
    const record = user
      ? await this.prisma.passwordResetCode.findFirst({
          where: { userId: user.id, usedAt: null },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    if (!user || !record || record.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException(RESET_CODE_INVALID);
    }
    if (record.attempts >= RESET_CODE_MAX_ATTEMPTS) {
      throw new UnauthorizedException(RESET_CODE_TOO_MANY);
    }
    if (!verificationCodeMatches(RESET_SCOPE, record.id, code, record.codeHash)) {
      await this.prisma.passwordResetCode.updateMany({
        where: { id: record.id, attempts: { lt: RESET_CODE_MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException(RESET_CODE_INVALID);
    }
    // Un solo uso (dos intentos simultáneos con el mismo código: solo uno pasa)
    const claim = await this.prisma.passwordResetCode.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claim.count === 0) throw new UnauthorizedException(RESET_CODE_INVALID);

    await this.usersService.updatePassword(user.id, newPassword);
    await this.revokeSessions(user.id);
    return { message: 'Contraseña actualizada exitosamente' };
  }

  /** Los JWT emitidos hasta ahora dejan de valer (ver token-revocation.util). */
  private async revokeSessions(userId: string) {
    if (!this.prisma) return;
    try {
      await this.prisma.user.update({ where: { id: userId }, data: { tokensValidAfter: revocationInstant() } });
      await this.cacheManager?.del(`user_session_${userId}`);
    } catch {
      // No bloquea el restablecimiento: la contraseña ya cambió
    }
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    return this.usersService.changePassword(userId, currentPassword, newPassword);
  }

  /** Sesión nueva para el usuario (la usa el cambio de correo/celular tras revocar las anteriores). */
  issueSession(user: { id: string; email: string; roles: Role[]; displayName?: string | null }) {
    return this.generateTokenResponse(user);
  }

  private generateTokenResponse(user: any) {
    const payload = { sub: user.id, email: user.email, roles: user.roles };
    return {
      accessToken: this.jwtService.sign(payload),
      user: {
        id: user.id,
        email: user.email,
        displayName: resolveDisplayName(user),
        roles: user.roles,
      },
    };
  }
}
