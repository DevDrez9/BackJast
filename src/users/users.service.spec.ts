import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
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

  it('accepts profile uploads under the configured public base only', async () => {
    const previous = process.env.STORAGE_PUBLIC_URL;
    process.env.STORAGE_PUBLIC_URL = 'https://cdn.example/media/';
    try {
      prismaService.user.findUnique.mockResolvedValue({ id: 'u', roles: ['SELLER'], sellerProfile: { logoUrl: 'logo' } });
      jest.spyOn(service, 'getMe').mockResolvedValue({} as never);
      for (const profilePictureUrl of [
        'https://cdn.example.evil/media/uploads/profiles/a.webp',
        'https://cdn.example/media/uploads/products/a.webp',
        'https://cdn.example/uploads/profiles/a.webp',
      ]) {
        await expect(service.updateMe('u', { profilePictureUrl })).rejects.toThrow('context=profiles');
      }
      expect(prismaService.user.update).not.toHaveBeenCalled();
      const profilePictureUrl = 'https://cdn.example/media/uploads/profiles/a.webp';
      await service.updateMe('u', { profilePictureUrl });
      expect(prismaService.user.update).toHaveBeenCalledWith({ where: { id: 'u' }, data: { profilePictureUrl } });
    } finally {
      if (previous === undefined) delete process.env.STORAGE_PUBLIC_URL;
      else process.env.STORAGE_PUBLIC_URL = previous;
    }
  });

  beforeEach(async () => {
    prismaService = {
      userConsent: { findFirst: jest.fn() },
      userBlock: { createMany: jest.fn(), deleteMany: jest.fn(), findMany: jest.fn() },
      userFollow: { createMany: jest.fn(), deleteMany: jest.fn(), count: jest.fn() },
      user: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      buyerProfile: { update: jest.fn() },
      cartItem: { deleteMany: jest.fn() },
      product: { updateMany: jest.fn() },
      offer: { updateMany: jest.fn() },
      storeStaff: { updateMany: jest.fn(), update: jest.fn() },
      deliveryProfile: { update: jest.fn() },
      storeVideo: { updateMany: jest.fn() },
      storeVideoComment: { deleteMany: jest.fn() },
      $queryRaw: jest.fn(),
      storeFollow: { findMany: jest.fn().mockResolvedValue([{ sellerId: 'other' }]), deleteMany: jest.fn(), count: jest.fn().mockResolvedValue(3) },
      $transaction: jest.fn(),
      sellerProfile: { updateMany: jest.fn(),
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

  it('permite repetir el bloqueo y el desbloqueo', async () => {
    const pair = { blockerId: 'alice', blockedId: 'bob' };
    prismaService.user.findUnique.mockResolvedValue({ id: 'bob' });
    prismaService.userBlock.createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    prismaService.userBlock.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(service.blockUser('alice', 'bob')).resolves.toBeUndefined();
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(service.unblockUser('alice', 'bob')).resolves.toBeUndefined();
    }
    expect(prismaService.userBlock.createMany.mock.calls).toEqual(Array(2).fill([{ data: pair, skipDuplicates: true }]));
    expect(prismaService.userFollow.deleteMany.mock.calls).toEqual(Array(2).fill([{
      where: { OR: [
        { followerId: 'alice', followedId: 'bob' },
        { followerId: 'bob', followedId: 'alice' },
      ] },
    }]));
    expect(prismaService.$transaction).toHaveBeenCalledTimes(2);
    expect(prismaService.userBlock.deleteMany.mock.calls).toEqual(Array(2).fill([{ where: pair }]));
  });

  it('rechaza el autobloqueo', async () => {
    await expect(service.blockUser('alice', 'alice')).rejects.toMatchObject({ status: 400 });
    expect(prismaService.userBlock.createMany).not.toHaveBeenCalled();
  });

  describe('setFollowing', () => {
    const pair = { followerId: 'alice', followedId: 'bob' };

    beforeEach(() => {
      prismaService.user.findUnique.mockResolvedValue({ id: 'alice' });
      prismaService.user.findFirst.mockResolvedValue({ sellerProfile: null });
    });

    it('sigue y deja de seguir de forma idempotente y cuenta las cuentas activas', async () => {
      prismaService.userFollow.createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      prismaService.userFollow.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      prismaService.userFollow.count.mockResolvedValueOnce(3).mockResolvedValueOnce(3).mockResolvedValue(2);
      for (const [action, count] of [[true, 3], [true, 3], [false, 2], [false, 2]] as const) {
        await expect(service.setFollowing('alice', 'bob', action)).resolves.toEqual({
          isFollowing: action, followersCount: count,
        });
      }
      expect(prismaService.userFollow.createMany).toHaveBeenCalledTimes(2);
      expect(prismaService.userFollow.createMany).toHaveBeenCalledWith({ data: pair, skipDuplicates: true });
      expect(prismaService.userFollow.deleteMany).toHaveBeenCalledTimes(2);
      expect(prismaService.userFollow.deleteMany).toHaveBeenCalledWith({ where: pair });
      expect(prismaService.userFollow.count).toHaveBeenCalledWith({
        where: { followedId: 'bob', follower: { deletedAt: null, status: 'ACTIVE' } },
      });
    });

    it.each([true, false])('valida al destinatario antes de escribir (%s)', async (action) => {
      await expect(service.setFollowing('alice', 'alice', action)).rejects.toMatchObject({ status: 400 });
      prismaService.user.findFirst.mockResolvedValueOnce({ sellerProfile: { id: 'store' } });
      await expect(service.setFollowing('alice', 'bob', action)).rejects.toMatchObject({
        status: 400, message: 'Esta cuenta tiene tienda. Sigue a la tienda.',
      });
      prismaService.user.findFirst.mockResolvedValueOnce(null);
      await expect(service.setFollowing('alice', 'bob', action)).rejects.toMatchObject({ status: 404 });
      expect(prismaService.user.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'bob', deletedAt: null, status: 'ACTIVE',
          blocksSent: { none: { blockedId: 'alice' } },
          blocksReceived: { none: { blockerId: 'alice' } },
        },
        select: { sellerProfile: { where: { deletedAt: null }, select: { id: true } } },
      });
      expect(prismaService.userFollow.createMany).not.toHaveBeenCalled();
      expect(prismaService.userFollow.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('createUser', () => {
    it('rechaza con 409 un correo registrado con otras mayusculas', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);
      prismaService.user.findFirst.mockResolvedValue({ email: 'Andres@gmail.com' });
      await expect(service.createUser({ email: 'andres@gmail.com', phone: '123', passwordHash: 'hash' }))
        .rejects.toMatchObject({ status: 409 });
      expect(prismaService.user.create).not.toHaveBeenCalled();
    });

    it('should throw ConflictException on P2002 error', async () => {
      const p2002Error = new Error('Unique constraint');
      (p2002Error as any).code = 'P2002';
      prismaService.user.create.mockRejectedValue(p2002Error);

      await expect(service.createUser({ email: 'test@t.com', phone: '123', passwordHash: 'hash' })).rejects.toThrow(ConflictException);
    });

    it.each([
      ['SellerProfile_kycCiNumber_key', 409],
      ['SellerProfile_storeName_key', undefined],
    ])('upgradeToSeller traduce solo el carnet repetido (%s)', async (index, status) => {
      const error = Object.assign(new Error('Unique constraint'), {
        code: 'P2002',
        meta: { modelName: 'SellerProfile', driverAdapterError: { cause: { kind: 'UniqueConstraintViolation', constraint: { index } } } },
      });
      prismaService.sellerProfile.findUnique = jest.fn().mockResolvedValue(null);
      prismaService.sellerProfile.create = jest.fn().mockRejectedValue(error);
      jest.spyOn(service, 'defaultPlanId').mockResolvedValue('plan');

      const result = await service.upgradeToSeller('u', '1234567').catch((e) => e);
      if (status) {
        expect(result.status).toBe(status);
        expect(result.message).toBe('El carnet de identidad ya está registrado');
      } else {
        expect(result).toBe(error);
      }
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

  it.each([false, true])('getMe conserva el KYC y comunica el requisito %s', async (required) => {
    prismaService.appSetting = { findUnique: jest.fn().mockResolvedValue({ value: required }) };
    prismaService.user.findUnique.mockResolvedValue({
      id: 'u', email: 'u@example.com', consents: [],
      sellerProfile: { id: 's', kycStatus: 'UNVERIFIED', categories: [] },
    });
    await expect(service.getMe('u')).resolves.toMatchObject({
      sellerIdentityRequired: required,
      sellerProfile: { kycStatus: 'UNVERIFIED', needsIdentity: required },
    });
  });

  describe('handleKycFailure', () => {
    it('guarda solo el CI y omite OCR e intentos con el flag apagado', async () => {
      await expect(service.saveCiIfOptional('u1', '1234567')).resolves.toBe(true);
      expect(prismaService.sellerProfile.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', kycStatus: { not: 'APPROVED' } },
        data: { kycCiNumber: 'encrypted-ci' },
      });
      await expect(service.verifyKycImage('1234567', Buffer.alloc(0))).resolves.toBeNull();
      await service.handleKycFailure('u1');
      expect(prismaService.sellerProfile.update).not.toHaveBeenCalled();
    });

    it('should increment kycOcrFails and block if >= 3', async () => {
      prismaService.appSetting = { findUnique: jest.fn().mockResolvedValue({ value: true }) };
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

  it('redacts the KYC photo from the user data export', async () => {
    const sellerProfile = { id: 's1', kycPhotoUrl: 'private://kyc/one.webp', products: [] };
    prismaService.user.findUnique.mockResolvedValue({ id: 'u1', sellerProfile });
    await expect(service.exportUserData('u1')).resolves.toEqual({
      id: 'u1', sellerProfile: { ...sellerProfile, kycPhotoUrl: null },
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

      expect(prismaService.storeFollow.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
      expect(prismaService.sellerProfile.updateMany).toHaveBeenCalledWith({ where: { id: 'other', followersCount: { not: 3 } }, data: { followersCount: 3 } });
      expect(res).toEqual({ message: 'Cuenta eliminada' });
      const data = prismaService.user.update.mock.calls[0][0].data;
      expect(prismaService.storeVideo.updateMany).toHaveBeenCalledWith({
        where: { authorId: 'u1', deletedAt: null }, data: { deletedAt: data.deletedAt },
      });
      expect(prismaService.storeVideoComment.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
      expect(prismaService.userFollow.deleteMany).toHaveBeenCalledWith({
        where: { OR: [{ followerId: 'u1' }, { followedId: 'u1' }] },
      });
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

  describe('consentimientos del usuario', () => {
    const user = { userId: 'u1' };
    const registeredAt = new Date('2026-12-06T12:00:00Z');

    it('GET devuelve null para cada tipo sin historial', async () => {
      prismaService.userConsent.findFirst.mockResolvedValue(null);
      const controller = new UsersController(service);
      await expect(controller.getConsents(user)).resolves.toEqual({
        terms: null,
        privacy: null,
        imageUse: null,
        currentVersions: { terms: '1.1', privacy: '1.0', imageUse: '1.1' },
      });
    });

    it('GET devuelve la aceptación de los términos, privacidad y uso de imagen', async () => {
      prismaService.userConsent.findFirst.mockImplementation(async ({ where, orderBy }) => {
        expect(where.userId).toBe(user.userId);
        expect(orderBy[0]).toEqual({ createdAt: 'desc' });
        return { version: where.type === 'PRIVACY' ? '1.0' : '1.1', granted: true, createdAt: registeredAt };
      });
      const controller = new UsersController(service);
      await expect(controller.getConsents(user)).resolves.toEqual({
        terms: { version: '1.1', acceptedAt: registeredAt },
        privacy: { version: '1.0', acceptedAt: registeredAt },
        imageUse: { granted: true, version: '1.1', updatedAt: registeredAt },
        currentVersions: { terms: '1.1', privacy: '1.0', imageUse: '1.1' },
      });
    });
  });

  describe('getMe', () => {
    it('no expone accountNumber: lo reemplaza por hasBankAccount', async () => {
      prismaService.user.findUnique.mockResolvedValue({
        id: 'u1', email: 'a@b.com', roles: ['BUYER', 'SELLER'],
        consents: [{ granted: true }],
        sellerProfile: { id: 's1', storeName: 'S', followersCount: 23, accountNumber: 'cifrado', showWhatsapp: false },
        buyerProfile: { id: 'b1' }, deliveryProfile: null, staffMembership: null,
      });

      const me: any = await service.getMe('u1');

      expect(me.imageUseConsent).toBe(true);
      expect(me.consents).toBeUndefined();
      expect(me.sellerProfile.followersCount).toBe(23);
      expect(me.sellerProfile.showWhatsapp).toBe(false);
      expect(prismaService.user.findUnique.mock.calls[0][0].select.sellerProfile.select.showWhatsapp).toBe(true);
      expect(prismaService.user.findUnique.mock.calls[0][0].select.sellerProfile.select.followersCount).toBe(true);
      expect(me.sellerProfile.hasBankAccount).toBe(true);
      expect(me.sellerProfile.accountNumber).toBeUndefined();
      const select = prismaService.user.findUnique.mock.calls[0][0].select;
      expect(select.passwordHash).toBeUndefined();
      expect(select.twoFactorSecret).toBeUndefined();
    });
  });
});
