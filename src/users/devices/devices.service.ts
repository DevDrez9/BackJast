import { Injectable } from '@nestjs/common';
import { DevicePlatform } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const DEVICE_SELECT = { id: true, token: true, platform: true, lastSeenAt: true, createdAt: true } as const;

/**
 * Tokens de notificaciones push (FCM) por dispositivo. El envío de push se
 * conecta después (NotificationsService); por ahora solo se registran.
 */
@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Registra o refresca el token. Si el token estaba en otra cuenta, pasa a esta (mismo teléfono, otro usuario). */
  register(userId: string, token: string, platform: DevicePlatform) {
    const now = new Date();
    return this.prisma.userDevice.upsert({
      where: { token },
      create: { userId, token, platform, lastSeenAt: now },
      update: { userId, platform, lastSeenAt: now },
      select: DEVICE_SELECT,
    });
  }

  list(userId: string) {
    return this.prisma.userDevice.findMany({ where: { userId }, orderBy: { lastSeenAt: 'desc' }, select: DEVICE_SELECT });
  }

  /** Al cerrar sesión. Idempotente. */
  async remove(userId: string, token: string) {
    await this.prisma.userDevice.deleteMany({ where: { userId, token } });
    return { message: 'Dispositivo eliminado' };
  }

  /** Tokens activos de un usuario (para el futuro envío de push). */
  async tokensOf(userId: string) {
    const rows = await this.prisma.userDevice.findMany({ where: { userId }, select: { token: true } });
    return rows.map((r) => r.token);
  }
}
