import { type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { StoresController } from './stores.controller';
import { StoresService } from './stores.service';

describe('seguimiento de tiendas y portada', () => {
  function setup() {
    let followersCount = 0;
    const prisma = {
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      user: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      storeFollow: { createMany: jest.fn(), deleteMany: jest.fn() },
      sellerProfile: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'owner', bannerUrl: 'https://cdn.example/banner.webp', followersCount: 2 }),
        findUnique: jest.fn().mockResolvedValue({ id: 'store', bannerUrl: 'https://cdn.example/old.webp' }),
        findUniqueOrThrow: jest.fn(() => ({ followersCount })),
        update: jest.fn(({ data }) => {
          if (data.followersCount) followersCount += data.followersCount.increment;
          return { followersCount, bannerUrl: data.bannerUrl };
        }),
      },
      review: { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 0 }, _count: 0 }) },
      product: { count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
    };
    const storage = { deleteFile: jest.fn().mockResolvedValue(undefined) };
    const cache = { del: jest.fn() };
    return { prisma, storage, cache, service: new StoresService(prisma as never, storage as never, {} as never, cache as never) };
  }

  it('incrementa y decrementa una sola vez y responde con el contador actual', async () => {
    const { service, prisma, cache } = setup();
    const controller = new StoresController(service, {} as never);
    prisma.storeFollow.createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    prisma.storeFollow.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    for (const isFollowing of [true, true, false, false]) {
      const action = isFollowing ? controller.follow.bind(controller) : controller.unfollow.bind(controller);
      await expect(action({ userId: 'buyer' }, 'store')).resolves.toEqual({ isFollowing, followersCount: Number(isFollowing) });
    }
    expect(cache.del.mock.calls).toEqual([['/stores/store'], ['/stores/store']]);
    expect(prisma.sellerProfile.update).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenCalledTimes(4);
  });

  it('consulta el seguimiento para el usuario autenticado sin leer la caché pública', async () => {
    const { service, prisma, cache } = setup();
    const controller = new StoresController(service, {} as never);
    const user = { userId: 'buyer', roles: ['BUYER'] };
    const context = {
      getHandler: () => controller.getFollowStatus,
      getClass: () => StoresController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
    expect(Reflect.getMetadata('__guards__', StoresController)).toContain(JwtAuthGuard);
    expect(new RolesGuard(new Reflector()).canActivate(context)).toBe(true);
    prisma.sellerProfile.findFirst
      .mockResolvedValueOnce({ followersCount: 2, followers: [{ userId: 'buyer' }] })
      .mockResolvedValueOnce({ followersCount: 1, followers: [] })
      .mockResolvedValueOnce(null);

    await expect(controller.getFollowStatus(user, 'store')).resolves.toEqual({ isFollowing: true, followersCount: 2 });
    await expect(controller.getFollowStatus(user, 'store')).resolves.toEqual({ isFollowing: false, followersCount: 1 });
    await expect(controller.getFollowStatus(user, 'store')).rejects.toMatchObject({ status: 404 });
    expect(prisma.sellerProfile.findFirst).toHaveBeenCalledWith({
      where: { id: 'store', deletedAt: null },
      select: { followersCount: true, followers: { where: { userId: 'buyer' }, select: { userId: true }, take: 1 } },
    });
    expect(cache.del).not.toHaveBeenCalled();
    expect(prisma.review.aggregate).not.toHaveBeenCalled();
  });

  it('rechaza la tienda propia y las cuentas inactivas', async () => {
    const { service, prisma } = setup();
    await expect(service.setFollowing('owner', 'store', true)).rejects.toMatchObject({ status: 400 });
    prisma.user.findUnique.mockResolvedValue({ status: 'SUSPENDED' });
    await expect(service.setFollowing('buyer', 'store', true)).rejects.toMatchObject({ status: 403 });
    expect(prisma.storeFollow.createMany).not.toHaveBeenCalled();
  });

  it('devuelve la portada, actualiza la imagen y borra el archivo reemplazado', async () => {
    const { service, storage, prisma, cache } = setup();
    const bannerUrl = 'https://cdn.example/banner.webp';
    const profile = await service.getPublicStore('store');
    expect(profile).toMatchObject({ bannerUrl, followersCount: 2 });
    expect(profile).not.toHaveProperty('isFollowing');
    expect(prisma.sellerProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ bannerUrl: true }) }));
    await expect(service.updateStoreProfile('owner', { bannerUrl })).resolves.toMatchObject({ bannerUrl });
    expect(storage.deleteFile).toHaveBeenCalledWith('https://cdn.example/old.webp');
    expect(cache.del).toHaveBeenCalledWith('/stores/store');
  });
});

