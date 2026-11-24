import { Test } from '@nestjs/testing';
import { AnalyticsService, PENDING_KEY, viewDay } from './analytics.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProductsService } from '../products/products.service';

describe('AnalyticsService (vistas por clic)', () => {
  let service: AnalyticsService;
  let prisma: any;
  let redis: any;
  let products: any;

  beforeEach(async () => {
    prisma = {
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      product: { findUnique: jest.fn().mockResolvedValue({ sellerId: 's1', status: 'ACTIVE', deletedAt: null }), update: jest.fn().mockResolvedValue({ id: 'p1', viewCount: 11 }) },
      sellerProfile: { findUnique: jest.fn().mockImplementation(async ({ where }) => where.id ? { id: where.id } : null), update: jest.fn() },
      storeStaff: { findUnique: jest.fn().mockResolvedValue(null) },
      viewDaily: { upsert: jest.fn(), groupBy: jest.fn() },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    redis = { set: jest.fn().mockResolvedValue('OK'), hincrby: jest.fn(), rename: jest.fn(), hgetall: jest.fn(), del: jest.fn().mockResolvedValue(1), on: jest.fn(), disconnect: jest.fn() };
    products = { syncViewCounts: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: ProductsService, useValue: products },
        { provide: AnalyticsService, useFactory: (p: any, pr: any) => new AnalyticsService(p, pr, redis), inject: [PrismaService, ProductsService] },
      ],
    }).compile();
    service = module.get(AnalyticsService);
  });

  it('cuenta la primera vista del visitante y la suma al hash pendiente', async () => {
    await expect(service.recordView('PRODUCT' as any, 'p1', { userId: 'u1' })).resolves.toEqual({ counted: true });
    expect(redis.set).toHaveBeenCalledWith('view:PRODUCT:p1:u:u1', '1', 'EX', 1800, 'NX');
    expect(redis.hincrby).toHaveBeenCalledWith(PENDING_KEY, 'PRODUCT:p1', 1);
  });

  it('no cuenta clics repetidos del mismo visitante dentro de 30 min', async () => {
    redis.set.mockResolvedValue(null);
    await expect(service.recordView('PRODUCT' as any, 'p1', { ip: '1.1.1.1', userAgent: 'x' })).resolves.toEqual({ counted: false });
    expect(redis.hincrby).not.toHaveBeenCalled();
  });

  it('no cuenta las vistas del dueño ni de sus encargados', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', deletedAt: null });
    await expect(service.recordView('PRODUCT' as any, 'p1', { userId: 'owner' })).resolves.toEqual({ counted: false });
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('producto pausado o inexistente → 404', async () => {
    prisma.product.findUnique.mockResolvedValue({ sellerId: 's1', status: 'PAUSED', deletedAt: null });
    await expect(service.recordView('PRODUCT' as any, 'p1', {})).rejects.toThrow('Producto no encontrado');
  });

  it('si Redis cae, guarda la vista directo en BD', async () => {
    redis.set.mockRejectedValue(new Error('ECONNREFUSED'));
    await service.recordView('PRODUCT' as any, 'p1', {});
    expect(prisma.viewDaily.upsert).toHaveBeenCalled();
    expect(prisma.product.update).toHaveBeenCalledWith(expect.objectContaining({ data: { viewCount: { increment: 1 } } }));
  });

  it('flush: renombra el hash (atómico), vuelca a ViewDaily + viewCount y actualiza Meilisearch', async () => {
    redis.hgetall.mockResolvedValue({ 'PRODUCT:p1': '10', 'STORE:s1': '3', 'BASURA:x': '1' });

    const total = await service.flush();

    expect(redis.rename).toHaveBeenCalledWith(PENDING_KEY, expect.stringContaining(`${PENDING_KEY}:flushing:`));
    expect(total).toBe(13);
    expect(prisma.viewDaily.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { targetType_targetId_day: { targetType: 'PRODUCT', targetId: 'p1', day: viewDay() } },
      update: { views: { increment: 10 } },
    }));
    expect(prisma.sellerProfile.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { viewCount: { increment: 3 } } });
    expect(products.syncViewCounts).toHaveBeenCalledWith([{ id: 'p1', viewCount: 11 }]);
    expect(redis.del).toHaveBeenCalled();
  });

  it('flush sin vistas pendientes no hace nada', async () => {
    redis.rename.mockRejectedValue(new Error('ERR no such key'));
    await expect(service.flush()).resolves.toBe(0);
    expect(prisma.viewDaily.upsert).not.toHaveBeenCalled();
  });

  it('viewDay usa el día de Bolivia (UTC-4)', () => {
    expect(viewDay(new Date('2026-10-02T02:00:00Z')).toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });

  it('topByViews suma los últimos N días', async () => {
    prisma.viewDaily.groupBy.mockResolvedValue([{ targetId: 'p2', _sum: { views: 40 } }, { targetId: 'p1', _sum: { views: 7 } }]);
    await expect(service.topByViews('PRODUCT' as any, 7, 10)).resolves.toEqual([{ id: 'p2', views: 40 }, { id: 'p1', views: 7 }]);
    expect(prisma.viewDaily.groupBy.mock.calls[0][0].orderBy).toEqual({ _sum: { views: 'desc' } });
  });
});
