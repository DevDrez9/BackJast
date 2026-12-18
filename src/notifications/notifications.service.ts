import { isSellerIdentityRequired } from '../config/app-settings';
import { Injectable, NotFoundException, Logger, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';

export type NotificationType = 'SYSTEM' | 'ORDER' | 'PAYMENT' | 'CHAT' | 'DELIVERY' | 'SUPPORT';

/** Mensajes de chat: como mucho un correo por conversación en esta ventana (push e in-app siempre). */
export const CHAT_EMAIL_WINDOW_MS = 30 * 60 * 1000;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('email-queue') private readonly emailQueue: Queue,
    @Optional() @InjectQueue('push-queue') private readonly pushQueue?: Queue,
  ) {}

  async createNotification(userId: string, title: string, message: string, type: NotificationType = 'SYSTEM', link?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (user && user.email && (await this.shouldEmail(userId, type, link))) {
      // Encolamos el email para que sea enviado de forma asíncrona con reintentos
      await this.enqueueEmail(user.email, title, message);
    }

    // Push (FCM) a todos los dispositivos del usuario, en segundo plano con reintentos
    await this.enqueuePush(userId, title, message, type, link);

    return this.prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type,
        link,
      }
    });
  }

  /**
   * Chat: un correo por conversación cada CHAT_EMAIL_WINDOW_MS. Si ya hay un
   * aviso de chat sin leer de la misma conversación en esa ventana, solo se
   * manda push + in-app (antes salía un correo por cada mensaje).
   */
  private async shouldEmail(userId: string, type: NotificationType, link?: string): Promise<boolean> {
    // Soporte se atiende dentro de la plataforma (in-app + push), sin correo.
    if (type === 'SUPPORT') return false;
    if (type !== 'CHAT' || !link) return true;
    const recent = await this.prisma.notification.findFirst({
      where: { userId, type: 'CHAT', link, isRead: false, createdAt: { gte: new Date(Date.now() - CHAT_EMAIL_WINDOW_MS) } },
      select: { id: true },
    });
    return !recent;
  }

  async persistBatch(db: Prisma.TransactionClient, users: string[], title: string, message: string, link: string) {
    for (let start = 0; start < users.length; start += 500) {
      await db.notification.createMany({
        data: users.slice(start, start + 500).map((userId) => ({ userId, title, message, type: 'SYSTEM', link })),
      });
    }
  }

  async pushBatch(users: string[], title: string, body: string, link: string) {
    if (!this.pushQueue) return;
    for (let start = 0; start < users.length; start += 500) {
      await this.pushQueue.addBulk(users.slice(start, start + 500).map((userId) => ({
        name: 'send-push',
        data: { userId, title, body, type: 'SYSTEM', link },
        opts: { attempts: 3, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: true },
      }))).catch((error: unknown) => this.logger.error('No se pudo encolar el lote de push', error));
    }
  }

  async createBatch(users: string[], title: string, message: string, link: string) {
    await this.persistBatch(this.prisma, users, title, message, link);
    await this.pushBatch(users, title, message, link);
  }

  async enqueuePush(userId: string, title: string, body: string, type: NotificationType, link?: string) {
    if (!this.pushQueue) return;
    await this.pushQueue
      .add('send-push', { userId, title, body, type, link: link ?? null }, { attempts: 3, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: true })
      .catch((err) => this.logger.error(`No se pudo encolar el push a ${userId}`, err));
  }

  async enqueueEmail(to: string, subject: string, text: string, html?: string) {
    await this.emailQueue.add('send-email', {
      to,
      subject,
      text,
      html,
    }).catch(err => {
      this.logger.error(`No se pudo encolar el email a ${to}`, err);
    });
  }

  // Los clientes anteriores abren Didit directamente desde estos enlaces.
  private async visibleNotifications(userId: string): Promise<Prisma.NotificationWhereInput> {
    if (await isSellerIdentityRequired(this.prisma)) return { userId };
    return {
      userId,
      OR: [{ link: null }, { link: { notIn: ['/identity', '/auth/kyc', '/store/verify-identity'] } }],
    };
  }

  async getUnread(userId: string, page = 1, limit = 20) {
    const where = { ...await this.visibleNotifications(userId), isRead: false };
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.notification.count({
        where,
      }),
    ]);
    return { items, page, limit, total };
  }

  async getHistory(userId: string, page = 1, limit = 20) {
    const where = await this.visibleNotifications(userId);
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.notification.count({
        where,
      }),
    ]);
    return { items, page, limit, total };
  }

  async markAsRead(notificationId: string, userId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.userId !== userId) throw new NotFoundException('Notificación no encontrada');

    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true }
    });
  }

  async markAllAsRead(userId: string) {
    return this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true }
    });
  }
}
