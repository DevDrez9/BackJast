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
      $queryRaw: jest.fn().mockResolvedValue([]),
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      user: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      storeFollow: { findMany: jest.fn(), count: jest.fn(), createMany: jest.fn(), deleteMany: jest.fn() },
      sellerProfile: {
        findMany: jest.fn(), updateMany: jest.fn(),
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

  it('pagina por fecha e id y consulta el seguimiento desde la cuenta del dueño', async () => {
    const { service, prisma } = setup();
    const controller = new StoresController(service, {} as never);
    prisma.sellerProfile.findFirst.mockResolvedValue({ id: 'store' });
    const createdAt = new Date('2026-10-10T10:00:00Z');
    const rows = ['c', 'b', 'a'].map(id => ({
      id, createdAt, user: { id, displayName: 'Nombre', email: 'private@example.com', profilePictureUrl: null },
    }));
    prisma.storeFollow.findMany.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows.slice(2));
    prisma.storeFollow.count.mockResolvedValue(3);
    const store = { id: 'shop', storeName: 'Shop', logoUrl: null, followersCount: 7 };
    prisma.sellerProfile.findMany.mockResolvedValueOnce([{ ...store, userId: 'c', followers: [{ userId: 'owner' }] }])
      .mockResolvedValueOnce([{ ...store, userId: 'a', followers: [] }]);
    const first = await controller.followers({ userId: 'owner' }, { limit: 2 });
    expect(first.items).toEqual([
      { userId: 'c', displayName: 'Nombre', avatarUrl: null, followedAt: createdAt, store: { ...store, isFollowing: true } },
      { userId: 'b', displayName: 'Nombre', avatarUrl: null, followedAt: createdAt, store: null },
    ]);
    expect(prisma.sellerProfile.findMany.mock.calls[0][0]).toMatchObject({
      where: { deletedAt: null, user: { status: 'ACTIVE' } }, select: { followers: { where: { userId: 'owner' } } },
    });
    const last = await controller.followers({ userId: 'owner' }, { limit: 2, cursor: first.nextCursor! });
    expect(last).toMatchObject({ total: 3, nextCursor: null, items: [{ store: { isFollowing: false } }] });
    expect(prisma.storeFollow.findMany.mock.calls[1][0]).toMatchObject({
      where: { sellerId: 'store', user: { deletedAt: null }, OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: 'b' } }] },
      take: 3, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  });

  it('devuelve el contador del perfil propio y rechaza cursores inválidos', async () => {
    const { service, prisma } = setup();
    expect(await service.getStoreProfile('owner')).toMatchObject({ followersCount: 2 });
    expect(prisma.sellerProfile.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ followersCount: true }),
    }));
    await expect(service.followers('owner', { cursor: 'bad' })).rejects.toThrow('Cursor inválido');
  });

  it('invalida el catálogo y ambos perfiles incluso al reparar un seguimiento existente', async () => {
    const { prisma, cache, storage } = setup();
    const redis = { deleteKey: jest.fn() };
    const catalog = { invalidateStore: jest.fn() };
    const service = new StoresService(prisma as never, storage as never, null!, cache as never, redis as never, catalog as never);
    prisma.storeFollow.createMany.mockResolvedValue({ count: 0 });
    prisma.storeFollow.count.mockResolvedValue(7);
    await service.setFollowing('buyer', 'store', true);
    expect(catalog.invalidateStore).toHaveBeenCalledWith('store');
    expect(redis.deleteKey).toHaveBeenCalledWith('market:signals:buyer');
    expect(redis.deleteKey).toHaveBeenCalledWith('reco:signals:buyer');
  });

  it('repara un contador desfasado incluso al repetir un seguimiento', async () => {
    const { service, prisma } = setup();
    prisma.storeFollow.createMany.mockResolvedValue({ count: 0 });
    prisma.storeFollow.count.mockResolvedValue(9);
    expect(await service.setFollowing('buyer', 'store', true)).toEqual({ isFollowing: true, followersCount: 9 });
    expect(prisma.storeFollow.count).toHaveBeenCalledWith({ where: { sellerId: 'store', user: { deletedAt: null } } });
  });

  it('incrementa y decrementa una sola vez y responde con el contador actual', async () => {
    const { service, prisma, cache } = setup();
    const controller = new StoresController(service, {} as never);
    prisma.storeFollow.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValue(0);
    prisma.storeFollow.createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    prisma.storeFollow.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    for (const isFollowing of [true, true, false, false]) {
      const action = isFollowing ? controller.follow.bind(controller) : controller.unfollow.bind(controller);
      await expect(action({ userId: 'buyer' }, 'store')).resolves.toEqual({ isFollowing, followersCount: Number(isFollowing) });
    }
    expect(cache.del.mock.calls).toEqual(Array(4).fill(['/stores/store']));
    expect(prisma.sellerProfile.updateMany).toHaveBeenLastCalledWith({ where: { id: 'store', followersCount: { not: 0 } }, data: { followersCount: 0 } });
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
      .mockResolvedValueOnce({ followersCount: 2, followers: [{ userId: 'buyer',notifyLives:false }] })
      .mockResolvedValueOnce({ followersCount: 1, followers: [] })
      .mockResolvedValueOnce(null);

    await expect(controller.getFollowStatus(user, 'store')).resolves.toEqual({ isFollowing: true, followersCount: 2,notifyLives:false });
    await expect(controller.getFollowStatus(user, 'store')).resolves.toEqual({ isFollowing: false, followersCount: 1,notifyLives:true });
    await expect(controller.getFollowStatus(user, 'store')).rejects.toMatchObject({ status: 404 });
    expect(prisma.sellerProfile.findFirst).toHaveBeenCalledWith({
      where: { id: 'store', deletedAt: null },
      select: { followersCount: true, followers: { where: { userId: 'buyer' }, select: { userId: true,notifyLives:true }, take: 1 } },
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

  it('reserva el pin oculto al dueño y cuenta los videos vigentes', async () => {
    const { service, prisma } = setup();
    const pin = { publicLat: 1, publicLng: 2, publicAddress: 'Calle' };
    const store = { ...pin, userId: 'owner', showOnMap: false, _count: { videos: 4 } };
    prisma.sellerProfile.findFirst.mockResolvedValue(store);
    const controller = new StoresController(service, {} as never);
    expect(await controller.getPublicStore('store')).toMatchObject({ publicLat: null, publicLng: null, publicAddress: null, videosCount: 4 });
    expect(await controller.getPublicStore('store', { roles: [], userId: 'owner' })).toMatchObject(pin);
    prisma.sellerProfile.findFirst.mockResolvedValue({ ...store, showOnMap: true });
    expect(await controller.getPublicStore('store')).toMatchObject(pin);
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

