import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from './notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { getQueueToken } from '@nestjs/bull';
import { NotFoundException } from '@nestjs/common';
import { Queue } from 'bull';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prismaService: PrismaService;
  let emailQueue: Queue;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique: jest.fn() },
            notification: {
              create: jest.fn(),
              findFirst: jest.fn(),
              findMany: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn(),
              count: jest.fn(),
            },
          },
        },
        {
          provide: getQueueToken('email-queue'),
          useValue: {
            add: jest.fn().mockResolvedValue({ id: '1' }),
          },
        },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
    prismaService = module.get<PrismaService>(PrismaService);
    emailQueue = module.get<Queue>(getQueueToken('email-queue'));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createNotification', () => {
    it('should create notification and enqueue email if user has email', async () => {
      const mockUser = { id: '1', email: 'test@test.com' };
      const mockNotification = { id: '1', userId: '1', title: 'Test' };
      
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (prismaService.notification.create as jest.Mock).mockResolvedValue(mockNotification);

      const result = await service.createNotification('1', 'Test', 'Msg');

      expect(result).toEqual(mockNotification);
      expect(emailQueue.add).toHaveBeenCalledWith('send-email', {
        to: 'test@test.com',
        subject: 'Test',
        text: 'Msg',
      });
      expect(prismaService.notification.create).toHaveBeenCalled();
    });
  });

  describe('correos de chat', () => {
    it('primer mensaje de una conversación: manda correo', async () => {
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue({ id: '1', email: 'ana@mail.com' });
      (prismaService.notification.findFirst as jest.Mock).mockResolvedValue(null);
      await service.createNotification('1', 'Nuevo mensaje', 'Hola', 'CHAT', '/chat/s1');
      expect(emailQueue.add).toHaveBeenCalledTimes(1);
    });

    it('ya hay un aviso sin leer de la misma conversación en la ventana: no repite el correo, sí crea la notificación', async () => {
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue({ id: '1', email: 'ana@mail.com' });
      (prismaService.notification.findFirst as jest.Mock).mockResolvedValue({ id: 'n-prev' });
      await service.createNotification('1', 'Nuevo mensaje', 'Hola otra vez', 'CHAT', '/chat/s1');
      expect(emailQueue.add).not.toHaveBeenCalled();
      expect(prismaService.notification.create).toHaveBeenCalled();
    });
  });

  it('soporte: no manda correo, solo notificación en la plataforma', async () => {
    (prismaService.user.findUnique as jest.Mock).mockResolvedValue({ id: '1', email: 'ana@mail.com' });
    await service.createNotification('1', 'Nueva consulta de soporte', 'Consulta T-1', 'SUPPORT', '/admin/support');
    expect(emailQueue.add).not.toHaveBeenCalled();
    expect(prismaService.notification.create).toHaveBeenCalled();
  });

  describe('getUnread', () => {
    it('should return unread notifications with pagination', async () => {
      const mockNotifications = [{ id: '1', userId: '1', isRead: false }];
      (prismaService.notification.findMany as jest.Mock).mockResolvedValue(mockNotifications);
      (prismaService.notification.count as jest.Mock).mockResolvedValue(1);

      const result = await service.getUnread('1', 1, 20);
      expect(result).toEqual({ items: mockNotifications, page: 1, limit: 20, total: 1 });
      expect(prismaService.notification.findMany).toHaveBeenCalledWith({
        where: { userId: '1', isRead: false, OR: [{ link: null }, { link: { notIn: ['/identity', '/auth/kyc', '/store/verify-identity'] } }] },
        orderBy: { createdAt: 'desc' },
        skip: 0,
        take: 20,
      });
    });
  });

  describe('markAsRead', () => {
    it('should throw NotFoundException if notification does not exist or user mismatch', async () => {
      (prismaService.notification.findUnique as jest.Mock).mockResolvedValue({ userId: '2' });
      await expect(service.markAsRead('1', '1')).rejects.toThrow(NotFoundException);
    });

    it('should update notification if found and user matches', async () => {
      (prismaService.notification.findUnique as jest.Mock).mockResolvedValue({ userId: '1' });
      (prismaService.notification.update as jest.Mock).mockResolvedValue({ id: '1', isRead: true });

      const result = await service.markAsRead('1', '1');
      expect(result).toEqual({ id: '1', isRead: true });
    });
  });

  describe('markAllAsRead', () => {
    it('should update all unread notifications for a user', async () => {
      (prismaService.notification.updateMany as jest.Mock).mockResolvedValue({ count: 2 });

      const result = await service.markAllAsRead('1');
      expect(result).toEqual({ count: 2 });
      expect(prismaService.notification.updateMany).toHaveBeenCalledWith({
        where: { userId: '1', isRead: false },
        data: { isRead: true }
      });
    });
  });
});
