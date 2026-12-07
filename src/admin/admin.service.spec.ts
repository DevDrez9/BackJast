import { Test, TestingModule } from '@nestjs/testing';
import { AdminService } from './admin.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { SupportService } from '../support/support.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { NotFoundException } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';

describe('AdminService', () => {
  let service: AdminService;
  let prisma: any;
  let support: any;
  const adminMediaUrl = jest.fn();

  beforeEach(async () => {
    adminMediaUrl.mockReset();
    prisma = {
      orderTicket: { findUnique: jest.fn() },
      supportTicket: { findFirst: jest.fn(), create: jest.fn() },
      user: { findUnique: jest.fn(), update: jest.fn() },
      sellerProfile: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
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
        { provide: StorageService, useValue: { adminMediaUrl } },
      ],
    }).compile();

    service = module.get(AdminService);
  });

  it('signs private KYC photos in the review queue without changing stored references', async () => {
    const rows = [{ id: 's1', kycPhotoUrl: 'private://kyc/one.webp' }, { id: 's2', kycPhotoUrl: null }];
    prisma.sellerProfile.findMany.mockResolvedValue(rows);
    adminMediaUrl.mockResolvedValueOnce('https://cdn.example/signed').mockResolvedValueOnce(null);
    await expect(service.getPendingKyc()).resolves.toEqual([
      { id: 's1', kycPhotoUrl: 'https://cdn.example/signed' }, rows[1],
    ]);
    expect(adminMediaUrl).toHaveBeenCalledWith('private://kyc/one.webp');
    expect(rows[0].kycPhotoUrl).toBe('private://kyc/one.webp');
  });

  it('signs the KYC photo in the admin status response', async () => {
    const seller = { id: 's1', userId: 'u1', kycPhotoUrl: 'private://kyc/one.webp' };
    prisma.sellerProfile.findUnique.mockResolvedValue(seller);
    prisma.sellerProfile.update.mockResolvedValue({ ...seller, kycStatus: 'APPROVED' });
    adminMediaUrl.mockResolvedValue('https://cdn.example/signed');
    await expect(service.updateKycStatus('s1', 'APPROVED')).resolves.toMatchObject({ kycPhotoUrl: 'https://cdn.example/signed' });
    expect(adminMediaUrl).toHaveBeenCalledWith(seller.kycPhotoUrl);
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
