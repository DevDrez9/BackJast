import { validateSync } from 'class-validator';
import { SuspendUserDto, AdminUsersQuery } from './dto/admin-users.dto';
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
  const del = jest.fn();
  const adminMediaUrl = jest.fn();

  beforeEach(async () => {
    del.mockReset();
    adminMediaUrl.mockReset();
    prisma = {
      orderTicket: { findUnique: jest.fn() },
      supportTicket: { findFirst: jest.fn(), create: jest.fn() },
      user: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), update: jest.fn() },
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
        { provide: CACHE_MANAGER, useValue: { del } },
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
    it('combina búsqueda, estado y sanciones sin reemplazar el OR de búsqueda', async () => {
      await service.getUsers(10, 2, 'Ana', 'ACTIVE', true);
      const { where, select } = prisma.user.findMany.mock.calls[0][0];
      expect(where.status).toBe('ACTIVE');
      expect(where.OR.length).toBeGreaterThan(0);
      expect(where.AND[0].OR).toEqual([
        { status: { not: 'ACTIVE' } }, { strikes: { gt: 0 } }, { suspendedUntil: { gt: expect.any(Date) } },
      ]);
      expect(select).toMatchObject({ status: true, strikes: true, suspendedUntil: true });
    });

    it('valida duración y filtros', () => {
      for (const days of [undefined, 0, 366, 1.5, '7']) {
        expect(validateSync(Object.assign(new SuspendUserDto(), { days }))).toHaveLength(1);
      }
      for (const days of [null, 1, 365]) {
        expect(validateSync(Object.assign(new SuspendUserDto(), { days }))).toHaveLength(0);
      }
      expect(validateSync(Object.assign(new AdminUsersQuery(), { status: 'UNKNOWN', sanctioned: 'yes' }))).toHaveLength(2);
    });

    it.each([null, 7])('suspende por %s días y elimina la sesión', async days => {
      prisma.user.findUnique.mockResolvedValue({ roles: ['BUYER'] });
      prisma.user.update.mockResolvedValue({ id: 'u', email: 'u@test.com' });
      const start = Date.now();
      await service.updateUserStatus('u', 'SUSPENDED', 'admin', false, days);
      const { data } = prisma.user.update.mock.calls[0][0];
      expect(data.status).toBe('SUSPENDED');
      if (days === null) expect(data.suspendedUntil).toBeNull();
      else {
        const time = data.suspendedUntil.getTime() - days * 86400000;
        expect(time).toBeGreaterThanOrEqual(start);
        expect(time).toBeLessThanOrEqual(Date.now());
      }
      expect(del).toHaveBeenCalledWith('user_session_u');
    });

    it.each([false, true])('reactiva y solo reinicia strikes a pedido (%s)', async reset => {
      prisma.user.findUnique.mockResolvedValue({ roles: [] });
      prisma.user.update.mockResolvedValue({ email: 'u@test.com' });
      await service.updateUserStatus('u', 'ACTIVE', 'admin', reset);
      expect(prisma.user.update.mock.calls[0][0].data).toEqual({
        status: 'ACTIVE', suspendedUntil: null, ...(reset ? { strikes: 0 } : {}),
      });
      expect(del).toHaveBeenCalledWith('user_session_u');
    });

    it.each(['admin', 'other'])('protege al administrador %s', async id => {
      prisma.user.findUnique.mockResolvedValue({ roles: id === 'admin' ? [] : ['ADMIN'] });
      await expect(service.updateUserStatus(id, 'BANNED', 'admin')).rejects.toThrow('administradores');
      await expect(service.updateUserStatus(id, 'SUSPENDED', 'admin')).rejects.toThrow('administradores');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('resetUserStrikes responde 404 si el usuario no existe', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.resetUserStrikes('nope', 'admin')).rejects.toThrow(NotFoundException);
    });

    it('updateUserStatus no devuelve passwordHash ni twoFactorSecret', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', roles: [] });
      prisma.user.update.mockResolvedValue({ id: 'u1', status: 'BANNED' });

      await service.updateUserStatus('u1', 'BANNED', 'admin');

      const select = prisma.user.update.mock.calls[0][0].select;
      expect(select).toBeDefined();
      expect(select.passwordHash).toBeUndefined();
      expect(select.twoFactorSecret).toBeUndefined();
    });
  });
});
