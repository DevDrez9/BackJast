import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { FeaturedService } from './featured.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { NotificationsService } from '../notifications/notifications.service';

const DAY = 24 * 60 * 60 * 1000;

/** Destacados pagados: tarifa diaria del admin, cupos, QR, webhook idempotente y reembolso prorrateado. */
describe('FeaturedService', () => {
  let service: FeaturedService;
  let prisma: any;
  let intents: any;

  const rate = { id: 'rate1', target: 'PRODUCT', department: null, pricePerDay: new Prisma.Decimal('10'), maxSlots: 2, minDays: 1, maxDays: 30, isActive: true };

  beforeEach(async () => {
    prisma = {
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's1', userId: 'owner', department: 'LA_PAZ', deletedAt: null }) },
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', sellerId: 's1', status: 'ACTIVE', deletedAt: null }) },
      featuredRate: { findMany: jest.fn().mockResolvedValue([rate]), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
      featuredPlacement: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'fp1', ...data })),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      paymentIntent: { create: jest.fn(), updateMany: jest.fn() },
      paymentLog: { create: jest.fn(), findMany: jest.fn() },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    intents = {
      generateQr: jest.fn().mockResolvedValue({ qrCodeUrl: 'data:qr', qrExpiresAt: new Date(Date.now() + 900_000), raw: {} }),
      refund: jest.fn(),
      releaseUnpaid: jest.fn(),
    };

    const module = await Test.createTestingModule({
      providers: [
        FeaturedService,
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentIntentsService, useValue: intents },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
      ],
    }).compile();
    service = module.get(FeaturedService);
  });

  describe('compra', () => {
    it('cobra pricePerDay × días con un QR FEATURED y copia el precio de la tarifa', async () => {
      const res: any = await service.createPlacement('owner', { target: 'PRODUCT' as any, productId: 'p1', days: 7 });

      expect(intents.generateQr.mock.calls[0][1].toString()).toBe('70');
      expect(prisma.paymentIntent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ purpose: 'FEATURED', sellerId: 's1' }) });
      expect(res.placement.amount.toString()).toBe('70');
      expect(res.placement.pricePerDay.toString()).toBe('10');
      expect(res.placement.endsAt.getTime() - res.placement.startsAt.getTime()).toBe(7 * DAY);
    });

    it('prefiere la tarifa del departamento de la tienda sobre la nacional', async () => {
      prisma.featuredRate.findMany.mockResolvedValue([rate, { ...rate, id: 'rateLP', department: 'LA_PAZ', pricePerDay: new Prisma.Decimal('15') }]);
      const res: any = await service.createPlacement('owner', { target: 'PRODUCT' as any, productId: 'p1', days: 2 });
      expect(res.placement.rateId).toBe('rateLP');
      expect(res.placement.amount.toString()).toBe('30');
    });

    it('sin cupos en esas fechas no genera QR', async () => {
      prisma.featuredPlacement.count.mockResolvedValue(2);
      await expect(service.createPlacement('owner', { target: 'PRODUCT' as any, productId: 'p1', days: 3 })).rejects.toThrow('No hay cupos');
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('re-chequea el cupo dentro de la transacción (dos compras simultáneas)', async () => {
      prisma.featuredPlacement.count.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
      await expect(service.createPlacement('owner', { target: 'PRODUCT' as any, productId: 'p1', days: 3 })).rejects.toThrow('No hay cupos');
      expect(prisma.featuredPlacement.create).not.toHaveBeenCalled();
    });

    it('respeta mínimo y máximo de días', async () => {
      await expect(service.createPlacement('owner', { target: 'PRODUCT' as any, productId: 'p1', days: 31 })).rejects.toThrow('entre 1 y 30 días');
    });

    it('no destaca productos de otra tienda ni inactivos', async () => {
      prisma.product.findUnique.mockResolvedValueOnce({ id: 'p1', sellerId: 'otra', status: 'ACTIVE' });
      await expect(service.createPlacement('owner', { target: 'PRODUCT' as any, productId: 'p1', days: 1 })).rejects.toThrow('Producto no encontrado');
      prisma.product.findUnique.mockResolvedValueOnce({ id: 'p1', sellerId: 's1', status: 'PAUSED' });
      await expect(service.createPlacement('owner', { target: 'PRODUCT' as any, productId: 'p1', days: 1 })).rejects.toThrow('Solo se pueden destacar productos activos');
    });

    it('solo el dueño compra (un encargado no)', async () => {
      prisma.sellerProfile.findUnique.mockResolvedValue(null);
      await expect(service.createPlacement('staff', { target: 'STORE' as any, days: 1 })).rejects.toThrow('Solo el dueño de la tienda');
    });
  });

  describe('webhook de pago', () => {
    it('activa el destacado y registra FEATURED_PAYMENT (pago directo a la plataforma)', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.featuredPlacement.findUnique.mockResolvedValue({
        id: 'fp1', sellerId: 's1', days: 3, amount: new Prisma.Decimal('30'), startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 3 * DAY), seller: { userId: 'owner' },
      });

      await service.handlePaid('pi1', { transactionId: 'pi1', bankReference: 'B1', amount: 30 });

      expect(prisma.featuredPlacement.update.mock.calls[0][0].data.status).toBe('ACTIVE');
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'FEATURED_PAYMENT', idempotencyKey: 'featured-B1' }) });
    });

    it('pago antes de la fecha de inicio → SCHEDULED', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.featuredPlacement.findUnique.mockResolvedValue({
        id: 'fp1', sellerId: 's1', days: 3, amount: new Prisma.Decimal('30'), startsAt: new Date(Date.now() + 2 * DAY), endsAt: new Date(Date.now() + 5 * DAY), seller: { userId: 'owner' },
      });
      await service.handlePaid('pi1', { transactionId: 'pi1', amount: 30 });
      expect(prisma.featuredPlacement.update.mock.calls[0][0].data.status).toBe('SCHEDULED');
    });

    it('si el inicio ya pasó, corre la ventana para no perder días pagados', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.featuredPlacement.findUnique.mockResolvedValue({
        id: 'fp1', sellerId: 's1', days: 2, amount: new Prisma.Decimal('20'), startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + DAY), seller: { userId: 'owner' },
      });
      await service.handlePaid('pi1', { transactionId: 'pi1', amount: 20 });
      const data = prisma.featuredPlacement.update.mock.calls[0][0].data;
      expect(data.endsAt.getTime() - data.startsAt.getTime()).toBe(2 * DAY);
    });

    it('es idempotente: un webhook duplicado no registra otro pago', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 0 });
      await service.handlePaid('pi1', { transactionId: 'pi1', amount: 30 });
      expect(prisma.featuredPlacement.update).not.toHaveBeenCalled();
      expect(prisma.paymentLog.create).not.toHaveBeenCalled();
    });
  });

  describe('cancelación', () => {
    it('reembolsa solo los días no usados contra el PaymentIntent', async () => {
      const startsAt = new Date(Date.now() - 2 * DAY + 60_000); // usó 2 días (redondeo hacia arriba)
      prisma.featuredPlacement.findUnique.mockResolvedValue({
        id: 'fp1', status: 'ACTIVE', days: 7, pricePerDay: new Prisma.Decimal('10'), startsAt, endsAt: new Date(startsAt.getTime() + 7 * DAY), paymentIntentId: 'pi1',
      });

      const res: any = await service.cancel('fp1', {});

      expect(res.refunded.toString()).toBe('50');
      expect(intents.refund).toHaveBeenCalledWith('pi1', expect.anything(), expect.stringContaining('5 día(s)'), 'featured-refund-fp1');
    });

    it('si no estaba pagado solo libera el QR', async () => {
      prisma.featuredPlacement.findUnique.mockResolvedValue({ id: 'fp1', status: 'AWAITING_PAYMENT', paymentIntentId: 'pi1' });
      await service.cancel('fp1', {});
      expect(intents.releaseUnpaid).toHaveBeenCalledWith('pi1', 'CANCELLED');
      expect(intents.refund).not.toHaveBeenCalled();
    });

    it('si la pasarela falla al reembolsar, el destacado NO queda cancelado (se puede reintentar)', async () => {
      const startsAt = new Date(Date.now() - DAY / 2);
      prisma.featuredPlacement.findUnique.mockResolvedValue({
        id: 'fp1', status: 'ACTIVE', days: 7, pricePerDay: new Prisma.Decimal('10'), startsAt, endsAt: new Date(startsAt.getTime() + 7 * DAY), paymentIntentId: 'pi1',
      });
      intents.refund.mockRejectedValue(new Error('gateway caída'));

      await expect(service.cancel('fp1', {})).rejects.toThrow('gateway caída');

      expect(prisma.featuredPlacement.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 'fp1', status: 'CANCELLED' },
        data: { status: 'ACTIVE' },
      });
    });
  });

  describe('pago tardío de un QR vencido (reviveExpired)', () => {
    const cancelled = (over: any = {}) => ({
      id: 'fp1', sellerId: 's1', rateId: 'rate1', productId: 'p1', status: 'CANCELLED', days: 3, amount: new Prisma.Decimal('30'),
      startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + 2 * DAY),
      seller: { userId: 'owner', deletedAt: null }, rate, product: { status: 'ACTIVE', deletedAt: null }, ...over,
    });

    it('reactiva el destacado con la ventana corrida y registra el pago', async () => {
      prisma.featuredPlacement.findUnique.mockResolvedValue(cancelled());
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.reviveExpired('pi1', { transactionId: 'pi1', bankReference: 'B9', amount: 30 })).resolves.toEqual({ ok: true });

      expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith({
        where: { id: 'pi1', status: 'EXPIRED' },
        data: expect.objectContaining({ status: 'PAID' }),
      });
      const data = prisma.featuredPlacement.update.mock.calls[0][0].data;
      expect(data.status).toBe('ACTIVE');
      expect(data.endsAt.getTime() - data.startsAt.getTime()).toBe(3 * DAY);
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'FEATURED_PAYMENT', idempotencyKey: 'featured-B9' }) });
    });

    it('sin cupo o con el producto pausado no se reactiva (el pago se devolverá)', async () => {
      prisma.featuredPlacement.findUnique.mockResolvedValue(cancelled());
      prisma.featuredPlacement.count.mockResolvedValue(2); // maxSlots = 2
      await expect(service.reviveExpired('pi1', { transactionId: 'pi1', amount: 30 })).resolves.toEqual({ ok: false, reason: 'NO_SLOTS' });

      prisma.featuredPlacement.findUnique.mockResolvedValue(cancelled({ product: { status: 'PAUSED', deletedAt: null } }));
      await expect(service.reviveExpired('pi1', { transactionId: 'pi1', amount: 30 })).resolves.toEqual({ ok: false, reason: 'UNAVAILABLE' });
      expect(prisma.paymentIntent.updateMany).not.toHaveBeenCalled();
    });
  });

  it('cron: activa los programados, vence los terminados y avisa una sola vez 24 h antes', async () => {
    prisma.featuredPlacement.findMany.mockResolvedValue([{ id: 'fp1', seller: { userId: 'owner' } }]);
    await service.rotateStatuses();
    const calls = prisma.featuredPlacement.updateMany.mock.calls.map((c: any) => c[0]);
    expect(calls[0]).toEqual(expect.objectContaining({ where: expect.objectContaining({ status: 'SCHEDULED' }), data: { status: 'ACTIVE' } }));
    expect(calls[1].data).toEqual({ status: 'EXPIRED' });
    expect(calls[2]).toEqual(expect.objectContaining({ where: { id: 'fp1', expiryNotifiedAt: null } }));
  });

  it('portada: rotación diaria estable y limitada', async () => {
    prisma.featuredPlacement.findMany.mockResolvedValue([
      { id: 'a', sellerId: 's', productId: 'pa' }, { id: 'b', sellerId: 's', productId: 'pb' }, { id: 'c', sellerId: 's', productId: 'pc' },
    ]);
    const first = await service.getActiveSponsored('PRODUCT' as any, undefined, 2);
    const second = await service.getActiveSponsored('PRODUCT' as any, undefined, 2);
    expect(first).toHaveLength(2);
    expect(first).toEqual(second);
  });
});
