import { Prisma } from '@prisma/client';
import { FeaturedCreditsService } from './featured-credits.service';

/**
 * Beneficio "1 producto destacado gratis cada N ventas": cada venta concretada
 * cuenta una sola vez, el premio se crea al llegar a N y se canjea sin pagar.
 */
describe('FeaturedCreditsService (destacado cada N ventas)', () => {
  let prisma: any;
  let featured: any;
  let notifications: any;
  let service: FeaturedCreditsService;
  let progress: number;

  const sellerWith = (featuredEverySales: number | null) => ({
    product: { seller: { id: 's1', userId: 'u1', deletedAt: null, plan: { id: 'plan-pro', featuredEverySales, featuredRewardDays: 7 } } },
  });

  beforeEach(() => {
    progress = 0;
    prisma = {
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      orderTicket: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(sellerWith(100)),
      },
      sellerProfile: {
        update: jest.fn().mockImplementation(async ({ data }: any) => {
          progress += data.rewardSalesProgress.increment;
          return { rewardSalesProgress: progress };
        }),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: any) => {
          if (progress < where.rewardSalesProgress.gte) return { count: 0 };
          progress -= data.rewardSalesProgress.decrement;
          return { count: 1 };
        }),
        findUnique: jest.fn(),
      },
      featuredCredit: {
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'c1', ...data })),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      featuredPlacement: { create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'fp1', ...data, product: { id: data.productId } })) },
      product: { findUnique: jest.fn() },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
    };
    featured = {
      resolveRate: jest.fn().mockResolvedValue({ id: 'rate-p', maxSlots: 5 }),
      countOverlapping: jest.fn().mockResolvedValue(0),
    };
    notifications = { createNotification: jest.fn() };
    service = new FeaturedCreditsService(prisma, featured, notifications);
  });

  describe('conteo de ventas', () => {
    it('cada orden cuenta una sola vez (marca atómica)', async () => {
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 0 });
      expect(await service.onSaleCompleted('o1')).toBeNull();
      expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', rewardCountedAt: null }, data: { rewardCountedAt: expect.any(Date) } });
    });

    it('sin el beneficio en el plan no suma (pero la venta queda marcada)', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(sellerWith(null));
      expect(await service.onSaleCompleted('o1')).toBeNull();
      expect(prisma.orderTicket.updateMany).toHaveBeenCalled();
      expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
    });

    it('la venta 100 crea un premio de 7 días, avisa a la tienda y el contador vuelve a 0', async () => {
      progress = 99;
      const credit: any = await service.onSaleCompleted('o100');
      expect(credit).toEqual(expect.objectContaining({ sellerId: 's1', days: 7, salesTarget: 100, planId: 'plan-pro' }));
      expect(progress).toBe(0);
      expect(notifications.createNotification).toHaveBeenCalledWith('u1', '¡Ganaste un destacado!', expect.stringContaining('100 ventas'), 'SYSTEM', '/featured/credits');
    });

    it('antes de llegar a N no hay premio', async () => {
      progress = 10;
      expect(await service.onSaleCompleted('o11')).toBeNull();
      expect(progress).toBe(11);
      expect(prisma.featuredCredit.create).not.toHaveBeenCalled();
    });

    it('si otra venta ya consumió el tramo, no se crea un segundo premio', async () => {
      progress = 99;
      prisma.sellerProfile.updateMany.mockResolvedValueOnce({ count: 0 });
      expect(await service.onSaleCompleted('o100')).toBeNull();
      expect(prisma.featuredCredit.create).not.toHaveBeenCalled();
    });
  });

  describe('canje', () => {
    beforeEach(() => {
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', userId: 'u1', deletedAt: null, department: 'LA_PAZ' });
      prisma.featuredCredit.findUnique.mockResolvedValue({ id: 'c1', sellerId: 's1', status: 'AVAILABLE', days: 7 });
      prisma.product.findUnique.mockResolvedValue({ id: 'p1', sellerId: 's1', status: 'ACTIVE', deletedAt: null });
    });

    it('crea un destacado de producto sin pago por los días del premio y marca el premio usado', async () => {
      const res: any = await service.redeem('u1', 'c1', { productId: 'p1' });
      const data = prisma.featuredPlacement.create.mock.calls[0][0].data;
      expect(data).toEqual(expect.objectContaining({ target: 'PRODUCT', productId: 'p1', creditId: 'c1', days: 7, status: 'ACTIVE', rateId: 'rate-p' }));
      expect(data.amount).toEqual(new Prisma.Decimal(0));
      expect(data).not.toHaveProperty('paymentIntentId');
      expect(data.endsAt.getTime() - data.startsAt.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
      expect(prisma.featuredCredit.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', status: 'AVAILABLE' }, data: { status: 'USED', usedAt: expect.any(Date) } });
      expect(res.placement.isReward).toBe(true);
    });

    it('un premio usado no se canjea dos veces (carrera incluida)', async () => {
      prisma.featuredCredit.findUnique.mockResolvedValue({ id: 'c1', sellerId: 's1', status: 'USED', days: 7 });
      await expect(service.redeem('u1', 'c1', { productId: 'p1' })).rejects.toThrow('ya se usó');
      prisma.featuredCredit.findUnique.mockResolvedValue({ id: 'c1', sellerId: 's1', status: 'AVAILABLE', days: 7 });
      prisma.featuredCredit.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.redeem('u1', 'c1', { productId: 'p1' })).rejects.toThrow('ya se usó');
      expect(prisma.featuredPlacement.create).not.toHaveBeenCalled();
    });

    it('respeta los cupos de destacado', async () => {
      featured.countOverlapping.mockResolvedValue(5);
      await expect(service.redeem('u1', 'c1', { productId: 'p1' })).rejects.toThrow('No hay cupos');
      expect(prisma.featuredCredit.updateMany).not.toHaveBeenCalled();
    });

    it('solo productos activos de la propia tienda', async () => {
      prisma.product.findUnique.mockResolvedValue({ id: 'p1', sellerId: 'otra', status: 'ACTIVE', deletedAt: null });
      await expect(service.redeem('u1', 'c1', { productId: 'p1' })).rejects.toThrow('Producto no encontrado');
      prisma.product.findUnique.mockResolvedValue({ id: 'p1', sellerId: 's1', status: 'PAUSED', deletedAt: null });
      await expect(service.redeem('u1', 'c1', { productId: 'p1' })).rejects.toThrow('productos activos');
    });

    it('un premio de otra tienda: 404', async () => {
      prisma.featuredCredit.findUnique.mockResolvedValue({ id: 'c1', sellerId: 'otra', status: 'AVAILABLE', days: 7 });
      await expect(service.redeem('u1', 'c1', { productId: 'p1' })).rejects.toThrow('Premio no encontrado');
    });
  });

  describe('plan vigente (BN2)', () => {
    it('usa el plan de la suscripción activa aunque el plan asignado no tenga el beneficio', async () => {
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', deletedAt: null, rewardSalesProgress: 3, plan: { id: 'p-part', code: 'PARTICULAR', name: 'Particular', featuredEverySales: null, featuredRewardDays: 7 } });
      prisma.sellerSubscription.findFirst.mockResolvedValue({ plan: { id: 'p-of', code: 'OFICIAL', name: 'Tienda oficial', featuredEverySales: 100, featuredRewardDays: 7 } });
      prisma.featuredCredit.findMany = jest.fn().mockResolvedValue([]);
      const res = await service.mine('u1');
      expect(res.benefitActive).toBe(true);
      expect(res.plan.code).toBe('OFICIAL');
      expect(res.progress).toMatchObject({ salesCounted: 3, salesTarget: 100, remaining: 97 });
    });

    it('sin suscripción usa el plan asignado', async () => {
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', deletedAt: null, rewardSalesProgress: 0, plan: { id: 'p-part', code: 'PARTICULAR', name: 'Particular', featuredEverySales: null, featuredRewardDays: 7 } });
      prisma.featuredCredit.findMany = jest.fn().mockResolvedValue([]);
      const res = await service.mine('u1');
      expect(res.benefitActive).toBe(false);
    });

    it('la venta cuenta con el plan de la suscripción activa', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(sellerWith(null));
      prisma.sellerSubscription.findFirst.mockResolvedValue({ plan: { id: 'p-of', code: 'OFICIAL', name: 'Tienda oficial', featuredEverySales: 1, featuredRewardDays: 5 } });
      const credit = await service.onSaleCompleted('o1');
      expect(credit).toMatchObject({ days: 5, planId: 'p-of', salesTarget: 1 });
    });
  });
});
