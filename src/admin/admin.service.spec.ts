import { Test, TestingModule } from '@nestjs/testing';
import { AdminService } from './admin.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { SupportService } from '../support/support.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { NotFoundException } from '@nestjs/common';

describe('AdminService', () => {
  let service: AdminService;
  let prisma: any;
  let support: any;

  beforeEach(async () => {
    prisma = {
      orderTicket: { findUnique: jest.fn() },
      supportTicket: { findFirst: jest.fn(), create: jest.fn() },
      user: { findUnique: jest.fn(), update: jest.fn() },
    };
    support = { resolveTicket: jest.fn().mockResolvedValue({ id: 't1', status: 'RESOLVED' }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentsService, useValue: {} },
        { provide: SupportService, useValue: support },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: CACHE_MANAGER, useValue: { del: jest.fn() } },
      ],
    }).compile();

    service = module.get(AdminService);
  });

  describe('resolveDispute', () => {
    it('usa el ticket abierto existente', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', paymentStatus: 'DISPUTED' });
      prisma.supportTicket.findFirst.mockResolvedValue({ id: 't1' });

      await service.resolveDispute('ORD-1', 'REFUND_BUYER' as any, 'admin1');

      expect(prisma.supportTicket.create).not.toHaveBeenCalled();
      expect(support.resolveTicket).toHaveBeenCalledWith('t1', 'admin1', { resolutionAction: 'REFUND_BUYER' });
    });

    it('crea un ticket si la orden quedó DISPUTED sin ticket (auto-disputa histórica) y la resuelve', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', paymentStatus: 'DISPUTED' });
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.supportTicket.create.mockResolvedValue({ id: 'nuevo' });

      const res = await service.resolveDispute('ORD-1', 'RELEASE_TO_SELLER' as any, 'admin1');

      expect(prisma.supportTicket.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ creatorId: 'admin1', entityType: 'ORDER', relatedEntityId: 'ORD-1', status: 'OPEN' }),
      });
      expect(support.resolveTicket).toHaveBeenCalledWith('nuevo', 'admin1', { resolutionAction: 'RELEASE_TO_SELLER' });
      expect(res).toEqual({ message: 'Disputa resuelta exitosamente' });
    });

    it('rechaza órdenes que no están en disputa', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', paymentStatus: 'HELD_IN_ESCROW' });
      await expect(service.resolveDispute('ORD-1', 'REFUND_BUYER' as any, 'admin1')).rejects.toThrow('La orden no está en disputa');
    });
  });

  describe('usuarios', () => {
    it('resetUserStrikes responde 404 si el usuario no existe', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.resetUserStrikes('nope')).rejects.toThrow(NotFoundException);
    });

    it('updateUserStatus no devuelve passwordHash ni twoFactorSecret', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
      prisma.user.update.mockResolvedValue({ id: 'u1', status: 'BANNED' });

      await service.updateUserStatus('u1', 'BANNED' as any);

      const select = prisma.user.update.mock.calls[0][0].select;
      expect(select).toBeDefined();
      expect(select.passwordHash).toBeUndefined();
      expect(select.twoFactorSecret).toBeUndefined();
    });
  });
});
