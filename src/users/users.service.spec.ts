import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ConflictException } from '@nestjs/common';
import * as launchTrial from '../plans/launch-trial.util';

jest.mock('../utils/encryption.util', () => ({
  ...jest.requireActual('../utils/encryption.util'),
  encryptDeterministic: jest.fn(() => 'encrypted-ci'),
}));

describe('UsersService', () => {
  let service: UsersService;
  let prismaService: any;

  beforeEach(async () => {
    prismaService = {
      user: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      buyerProfile: { update: jest.fn() },
      cartItem: { deleteMany: jest.fn() },
      product: { updateMany: jest.fn() },
      offer: { updateMany: jest.fn() },
      storeStaff: { updateMany: jest.fn(), update: jest.fn() },
      deliveryProfile: { update: jest.fn() },
      $transaction: jest.fn(),
      sellerProfile: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      subscriptionPlan: {
        findFirst: jest.fn().mockResolvedValue({ id: 'default-plan' }),
        findUnique: jest.fn().mockResolvedValue({ id: 'launch-plan', isActive: true }),
      },
      planOption: { findFirst: jest.fn().mockResolvedValue({ id: 'monthly-option' }) },
      sellerSubscription: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prismaService },
        { provide: StorageService, useValue: { deleteFile: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    prismaService.$transaction.mockImplementation(async (cb: any) => cb(prismaService));
  });

  describe('createUser', () => {
    it('should throw ConflictException on P2002 error', async () => {
      const p2002Error = new Error('Unique constraint');
      (p2002Error as any).code = 'P2002';
      prismaService.user.create.mockRejectedValue(p2002Error);

      await expect(service.createUser({ email: 'test@t.com', phone: '123', passwordHash: 'hash' })).rejects.toThrow(ConflictException);
    });

    it('should create user successfully', async () => {
      const mockUser = { id: '1', email: 'test@t.com' };
      prismaService.user.create.mockResolvedValue(mockUser);

      const res = await service.createUser({ email: 'test@t.com', phone: '123', passwordHash: 'hash' });
      expect(res).toEqual(mockUser);
      expect(prismaService.sellerSubscription.create).not.toHaveBeenCalled();
    });

    it('grants the trial when seller registration creates a profile with a CI', async () => {
      const trialOpen = jest.spyOn(launchTrial, 'trialOpen').mockReturnValue(true);
      const mockUser = { id: '1', email: 'test@t.com' };
      prismaService.user.create.mockResolvedValue({ ...mockUser, sellerProfile: { id: 'seller-1' } });
      try {
        await expect(service.createUser({ ...mockUser, phone: '123', passwordHash: 'hash', roles: ['BUYER', 'SELLER'] }, '1234567'))
          .resolves.toEqual(mockUser);
      } finally {
        trialOpen.mockRestore();
      }

      expect(prismaService.user.create.mock.calls[0][0].data.sellerProfile.create.kycCiNumber).toBe('encrypted-ci');
      expect(prismaService.sellerSubscription.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ sellerId: 'seller-1', status: 'ACTIVE', priceSnapshot: 0, note: launchTrial.TRIAL_NOTE }),
      });
      expect(prismaService.sellerProfile.update).toHaveBeenCalledWith({
        where: { id: 'seller-1' }, data: { planId: 'launch-plan' },
      });
    });
  });

  describe('handleKycFailure', () => {
    it('should increment kycOcrFails and block if >= 3', async () => {
      prismaService.sellerProfile.findUnique.mockResolvedValue({ kycOcrFails: 2, kycStatus: 'PENDING' });
      
      await expect(service.handleKycFailure('u1')).rejects.toThrow('3 intentos');
      expect(prismaService.sellerProfile.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'u1' },
          data: expect.objectContaining({
            kycOcrFails: { increment: 1 },
            kycStatus: 'MANUAL_REVIEW'
          })
        })
      );
    });
  });

  describe('deleteAccount', () => {
    it('libera email y celular, pausa la tienda y NO devuelve datos sensibles', async () => {
      prismaService.user.findUnique.mockResolvedValue({
        id: 'u1', email: 'a@b.com', phone: '+59170000000',
        sellerProfile: { id: 's1', kycPhotoUrl: 'http://x/uploads/kyc/1.webp' },
        buyerProfile: { id: 'b1' }, deliveryProfile: null, staffMembership: null,
      });

      const res = await service.deleteAccount('u1');

      expect(res).toEqual({ message: 'Cuenta eliminada' });
      const data = prismaService.user.update.mock.calls[0][0].data;
      expect(data.email).toMatch(/^deleted_\d+_a@b\.com$/);
      expect(data.phone).toMatch(/^deleted_\d+_\+59170000000$/);
      expect(data.status).toBe('BANNED');
      expect(prismaService.product.updateMany).toHaveBeenCalledWith({ where: { sellerId: 's1', status: 'ACTIVE' }, data: { status: 'PAUSED' } });
      expect(prismaService.offer.updateMany).toHaveBeenCalledWith({ where: { sellerId: 's1', status: 'ACTIVE' }, data: { status: 'CANCELLED' } });
      expect(prismaService.cartItem.deleteMany).toHaveBeenCalled();
      // Los encargados de la tienda pierden el acceso
      expect(prismaService.storeStaff.updateMany).toHaveBeenCalledWith({ where: { sellerId: 's1' }, data: { isActive: false } });
    });
  });

  describe('getMe', () => {
    it('no expone accountNumber: lo reemplaza por hasBankAccount', async () => {
      prismaService.user.findUnique.mockResolvedValue({
        id: 'u1', email: 'a@b.com', roles: ['BUYER', 'SELLER'],
        sellerProfile: { id: 's1', storeName: 'S', accountNumber: 'cifrado' },
        buyerProfile: { id: 'b1' }, deliveryProfile: null, staffMembership: null,
      });

      const me: any = await service.getMe('u1');

      expect(me.sellerProfile.hasBankAccount).toBe(true);
      expect(me.sellerProfile.accountNumber).toBeUndefined();
      const select = prismaService.user.findUnique.mock.calls[0][0].select;
      expect(select.passwordHash).toBeUndefined();
      expect(select.twoFactorSecret).toBeUndefined();
    });
  });
});
