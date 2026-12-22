import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { ContactChannel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { UsersService } from '../../users/users.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';
import { generateVerificationCode, hashVerificationCode, verificationCodeMatches } from '../../common/utils/verification-code.util';
import { revocationInstant } from '../token-revocation.util';
import { AuthService } from '../auth.service';
import { RequestContactChangeDto } from './contact-change.dto';
import { phoneLookupVariants } from '../../common/utils/phone.util';

export const CONTACT_CODE_TTL_MS = 10 * 60 * 1000;
export const CONTACT_CODE_MAX_ATTEMPTS = 5;
export const CONTACT_CHANGES_PER_HOUR = 3;
const SCOPE = 'contact-change';

export const MSG = {
  oneField: 'Envía el correo o el celular nuevo (uno a la vez)',
  badPassword: 'La contraseña actual no es correcta',
  sameEmail: 'El correo nuevo es igual al actual',
  samePhone: 'El celular nuevo es igual al actual',
  emailTaken: 'El correo ya está en uso',
  phoneTaken: 'El celular ya está en uso',
  tooMany: 'Demasiadas solicitudes de cambio. Intenta de nuevo en una hora.',
  notFound: 'Solicitud no encontrada',
  notPending: 'La solicitud ya no está vigente. Pide un código nuevo.',
  expired: 'El código venció. Pide uno nuevo.',
  maxAttempts: 'Demasiados intentos. Pide un código nuevo.',
  wrongCode: 'Código incorrecto',
};

/**
 * Cambio de correo o celular con la sesión iniciada (2 pasos):
 * 1. Contraseña actual → se envía un código de 6 dígitos (10 min, 5 intentos).
 *    - Correo nuevo: el código va al correo NUEVO (prueba que es suyo).
 *    - Celular nuevo: no hay proveedor de SMS configurado, así que el código va
 *      al correo de la cuenta (prueba que es el dueño). `channel` dice a dónde fue.
 * 2. Código → se aplica el cambio, se revocan las sesiones anteriores
 *    (User.tokensValidAfter) y se devuelve el perfil con un token nuevo.
 */
@Injectable()
export class ContactChangeService {
  private readonly logger = new Logger(ContactChangeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
    @Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  async request(userId: string, dto: RequestContactChangeDto) {
    const email = dto.email?.trim().toLowerCase();
    const phone = dto.phone?.trim();
    if ((!email && !phone) || (email && phone)) throw new BadRequestException(MSG.oneField);

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt) throw new NotFoundException('Usuario no encontrado');
    if (!(await bcrypt.compare(dto.currentPassword ?? '', user.passwordHash))) throw new UnauthorizedException(MSG.badPassword);

    if (email) {
      if (email.toLowerCase() === user.email.toLowerCase()) throw new BadRequestException(MSG.sameEmail);
      const taken = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, id: { not: userId } }, select: { id: true } });
      if (taken) throw new ConflictException(MSG.emailTaken);
    } else {
      if (phone === user.phone) throw new BadRequestException(MSG.samePhone);
      const taken = await this.prisma.user.findFirst({ where: { phone: { in: phoneLookupVariants(phone!) }, id: { not: userId } }, select: { id: true } });
      if (taken) throw new ConflictException(MSG.phoneTaken);
    }

    const recent = await this.prisma.contactChangeRequest.count({
      where: { userId, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
    });
    if (recent >= CONTACT_CHANGES_PER_HOUR) throw new HttpException(MSG.tooMany, HttpStatus.TOO_MANY_REQUESTS);

    const id = randomUUID();
    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + CONTACT_CODE_TTL_MS);
    const channel = ContactChannel.EMAIL;
    const sendTo = email ?? user.email;

    await this.prisma.$transaction([
      // Una sola solicitud vigente por usuario
      this.prisma.contactChangeRequest.updateMany({
        where: { userId, confirmedAt: null, cancelledAt: null },
        data: { cancelledAt: new Date() },
      }),
      this.prisma.contactChangeRequest.create({
        data: {
          id,
          userId,
          newEmail: email ?? null,
          newPhone: phone ?? null,
          channel,
          codeHash: hashVerificationCode(SCOPE, id, code),
          expiresAt,
        },
      }),
    ]);

    if (email) await this.notifications.enqueueEmail(user.email, 'Solicitud de cambio de correo en Jast',
      'Se solicitó cambiar tu correo. Si no fuiste tú, cancela la solicitud desde tu cuenta y cambia tu contraseña.');
    const what = email ? 'tu correo' : 'tu celular';
    const target = email ? email : phone!;
    await this.notifications.enqueueEmail(
      sendTo,
      `Tu código para cambiar ${what} - Jast`,
      `Hola,\n\nTu código para cambiar ${what} a ${target} es: ${code}\n\nVence en 10 minutos. Si no fuiste tú, cambia tu contraseña y no compartas este código.\n\nEl equipo de Jast`,
      `<p>Hola,</p><p>Tu código para cambiar ${what} a <b>${escapeHtml(target)}</b> es:</p>` +
        `<p style="font-size:28px;letter-spacing:6px;font-weight:bold">${code}</p>` +
        `<p>Vence en 10 minutos. Si no fuiste tú, cambia tu contraseña y no compartas este código.</p><p>El equipo de Jast</p>`,
    );

    return { changeId: id, channel, sentTo: maskEmail(sendTo), expiresAt };
  }

  async cancel(userId:string) {
    const result=await this.prisma.contactChangeRequest.updateMany({
      where:{userId,confirmedAt:null,cancelledAt:null},data:{cancelledAt:new Date()}
    });
    return {cancelled:result.count>0};
  }

  async confirm(userId: string, changeId: string, code: string) {
    const req = await this.prisma.contactChangeRequest.findUnique({ where: { id: changeId } });
    if (!req || req.userId !== userId) throw new NotFoundException(MSG.notFound);
    if (req.confirmedAt || req.cancelledAt) throw new BadRequestException(MSG.notPending);
    if (req.expiresAt.getTime() < Date.now()) throw new BadRequestException(MSG.expired);
    if (req.attempts >= CONTACT_CODE_MAX_ATTEMPTS) throw new BadRequestException(MSG.maxAttempts);

    if (!verificationCodeMatches(SCOPE, req.id, code, req.codeHash)) {
      // Contador atómico: dos intentos simultáneos no pasan del máximo
      await this.prisma.contactChangeRequest.updateMany({
        where: { id: req.id, attempts: { lt: CONTACT_CODE_MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException(MSG.wrongCode);
    }

    const before = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!before || before.deletedAt) throw new NotFoundException('Usuario no encontrado');

    const validAfter = revocationInstant();
    let updated;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        const claim = await tx.contactChangeRequest.updateMany({
          where: { id: req.id, confirmedAt: null, cancelledAt: null },
          data: { confirmedAt: new Date() },
        });
        if (claim.count === 0) throw new BadRequestException(MSG.notPending);
        return tx.user.update({
          where: { id: userId },
          data: {
            ...(req.newEmail ? { email: req.newEmail } : {}),
            ...(req.newPhone ? { phone: req.newPhone } : {}),
            tokensValidAfter: validAfter,
          },
        });
      });
    } catch (error: any) {
      if (error?.code === 'P2002') throw new ConflictException(req.newEmail ? MSG.emailTaken : MSG.phoneTaken);
      throw error;
    }

    // Sesiones anteriores fuera: caché de JwtStrategy y sockets abiertos
    try {
      await this.cache?.del(`user_session_${userId}`);
    } catch {
      this.logger.warn(`No se pudo invalidar la sesión cacheada de ${userId}`);
    }
    this.realtime?.disconnectUser(userId);

    // Aviso de seguridad al correo anterior (o al de la cuenta si cambió el celular)
    const changed = req.newEmail ? `tu correo a ${req.newEmail}` : `tu celular a ${req.newPhone}`;
    this.notifications
      .enqueueEmail(
        before.email,
        'Se cambiaron los datos de tu cuenta - Jast',
        `Hola,\n\nSe cambió ${changed}. Se cerraron las sesiones abiertas en otros dispositivos.\nSi no fuiste tú, escríbenos desde «Ayuda y reclamos» o restablece tu contraseña.\n\nEl equipo de Jast`,
      )
      .catch(() => undefined);

    const session = this.auth.issueSession(updated);
    const profile = await this.users.getMe(userId);
    return { ...profile, accessToken: session.accessToken };
  }
}

function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!domain) return email;
  const visible = user.slice(0, Math.min(2, user.length));
  return `${visible}${'*'.repeat(Math.max(user.length - visible.length, 1))}@${domain}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
