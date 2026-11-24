import { MeiliSearchService } from '../search/meili-search.service';
import { ProductCacheService } from '../products/product-cache.service';
import { Test } from '@nestjs/testing';
import { PaymentProviderException } from '../payments/payment-provider.exception';
import { Prisma } from '@prisma/client';
import { SubscriptionsService } from './subscriptions.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { NotificationsService } from '../notifications/notifications.service';

const D = (v: number | string) => new Prisma.Decimal(v);
const DAY = 86_400_000;

/**
 * Suscripciones: cobro por QR (sin escrow), activación idempotente,
 * renovación desde el fin del período, gracia y caída al plan de respaldo.
 */
describe('SubscriptionsService', () => {
  let service: SubscriptionsService;
  let prisma: any;
  let intents: any;
  let notifications: any;
  let search: { syncStore: jest.Mock };
  let cache: { invalidateStore: jest.Mock };

  const option = (over: any = {}) => ({
    id: 'opt-pro-m',
    planId: 'pro',
    billingPeriod: 'MONTHLY',
    price: D(49),
    commissionPercentage: D(6),
    isActive: true,
    plan: { id: 'pro', name: 'Pro', isActive: true, isPublic: true, deletedAt: null },
    ...over,
  });

  beforeEach(async () => {
    prisma = {
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's1', userId: 'u1', deletedAt: null }), update: jest.fn() },
      planOption: { findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null) },
      sellerSubscription: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'sub-new', ...data })),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ fallbackPlanId: null }), findFirst: jest.fn().mockResolvedValue({ id: 'particular' }) },
      paymentIntent: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ ...data, status: 'AWAITING_PAYMENT' })),
      },
      paymentLog: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
    intents = {
      generateQr: jest.fn().mockResolvedValue({ qrCodeUrl: 'data:qr', qrExpiresAt: new Date(Date.now() + 900_000), raw: {} }),
      releaseUnpaid: jest.fn().mockResolvedValue(true),
    };
    notifications = { createNotification: jest.fn() };
    search = { syncStore: jest.fn() };
    cache = { invalidateStore: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        SubscriptionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentIntentsService, useValue: intents },
        { provide: NotificationsService, useValue: notifications },
        { provide: MeiliSearchService, useValue: search },
        { provide: ProductCacheService, useValue: cache },
      ],
    }).compile();
    service = module.get(SubscriptionsService);
  });

  describe('elegir plan', () => {
    it('opción paga: crea la suscripción PENDIENTE con el precio/comisión de la opción y un QR SUBSCRIPTION', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option());
      const res: any = await service.subscribe('u1', 'opt-pro-m');
      expect(prisma.sellerSubscription.create.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ status: 'PENDING_PAYMENT', priceSnapshot: D(49), commissionSnapshot: D(6), billingPeriod: 'MONTHLY' }),
      );
      expect(intents.generateQr.mock.calls[0][1].toString()).toBe('49');
      expect(prisma.paymentIntent.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ purpose: 'SUBSCRIPTION', sellerId: 's1', subscriptionId: 'sub-new' }));
      expect(res.payment.qrData.qrImageBase64).toBe('data:qr');
      // La comisión no cambia hasta pagar
      expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
    });

    it('si la pasarela falla al generar el QR: no crea la suscripción ni cancela la pendiente anterior', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option());
      // 1ª búsqueda: suscripción vigente (ninguna); 2ª: pendiente anterior de otra opción con QR vivo
      prisma.sellerSubscription.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'old-pending', planOptionId: 'opt-basic' });
      prisma.paymentIntent.findFirst.mockResolvedValueOnce({ id: 'pi-old', totalAmount: D(19), qrCodeUrl: 'q', qrExpiresAt: new Date(Date.now() + 60_000), status: 'AWAITING_PAYMENT' });
      intents.generateQr.mockRejectedValue(new PaymentProviderException('QR', 'API Key invalida o inactiva', 401));

      await expect(service.subscribe('u1', 'opt-pro-m')).rejects.toThrow(PaymentProviderException);
      expect(prisma.sellerSubscription.create).not.toHaveBeenCalled();
      expect(prisma.paymentIntent.create).not.toHaveBeenCalled();
      expect(intents.releaseUnpaid).not.toHaveBeenCalled();
      expect(prisma.sellerSubscription.updateMany).not.toHaveBeenCalled();
    });

    it('opción NONE (solo comisión) sin suscripción paga: cambia de plan al instante, sin QR', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option({ id: 'opt-none', billingPeriod: 'NONE', price: D(0), commissionPercentage: D(12), planId: 'particular' }));
      await service.subscribe('u1', 'opt-none');
      expect(prisma.sellerProfile.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { planId: 'particular' } });
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('bajar de plan (anual Pro → mensual Básico) se programa para el fin del período', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option({ id: 'opt-basic', price: D(19) }));
      prisma.sellerSubscription.findFirst.mockResolvedValueOnce({ id: 'cur', planOptionId: 'opt-pro-a', priceSnapshot: D(1200), billingPeriod: 'ANNUAL', currentPeriodEnd: new Date(Date.now() + 30 * DAY) });
      const res: any = await service.subscribe('u1', 'opt-basic');
      expect(res.scheduled).toBe(true);
      expect(prisma.sellerSubscription.update).toHaveBeenCalledWith({ where: { id: 'cur' }, data: { scheduledPlanOptionId: 'opt-basic', cancelAtPeriodEnd: true } });
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('la misma opción vigente: pide renovar en lugar de duplicar', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option());
      prisma.sellerSubscription.findFirst.mockResolvedValueOnce({ id: 'cur', planOptionId: 'opt-pro-m', priceSnapshot: D(49), billingPeriod: 'MONTHLY' });
      await expect(service.subscribe('u1', 'opt-pro-m')).rejects.toThrow('Para extenderla usa "Renovar"');
    });

    it('un plan privado o inactivo no se puede elegir', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option({ plan: { id: 'pro', isActive: true, isPublic: false, deletedAt: null } }));
      await expect(service.subscribe('u1', 'opt-pro-m')).rejects.toThrow('Opción de plan no disponible');
    });

    it('reutiliza el QR vigente si vuelve a elegir la misma opción pendiente', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option());
      prisma.sellerSubscription.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'pend', planOptionId: 'opt-pro-m' });
      prisma.paymentIntent.findFirst.mockResolvedValue({ id: 'pi-live', totalAmount: D(49), qrCodeUrl: 'data:old', qrExpiresAt: new Date(Date.now() + 60_000), status: 'AWAITING_PAYMENT' });
      const res: any = await service.subscribe('u1', 'opt-pro-m');
      expect(res.payment.paymentIntentId).toBe('pi-live');
      expect(intents.generateQr).not.toHaveBeenCalled();
    });
  });

  it('sincroniza el catálogo al vencer la gracia y avisa que la tienda está pausada', async () => {
    prisma.sellerSubscription.findUnique.mockResolvedValue({
      id: 'sub', status: 'GRACE', sellerId: 's1', planId: 'pro', seller: { userId: 'u1' },
    });
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ id: 'fallback', code: 'SIN_SUSCRIPCION', canSell: false });
    await service.expire('sub');
    expect(search.syncStore).toHaveBeenCalledWith('s1');
    expect(cache.invalidateStore).toHaveBeenCalledWith('s1');
    expect(notifications.createNotification.mock.calls[0][2]).toContain(
      "Tu tienda está pausada: ya no aparece en Jast y no puedes vender ni hacer lives hasta que pagues tu plan desde 'Mi plan'.",
    );
  });

  it('ignora un vencimiento obsoleto cuando la vigencia ya fue extendida', async () => {
    const now = new Date('2026-11-24T12:00:00Z');
    prisma.sellerSubscription.findUnique.mockResolvedValue({
      id: 'sub', status: 'ACTIVE', currentPeriodEnd: new Date(now.getTime() + DAY),
    });
    await service.expire('sub', now);
    expect(prisma.sellerSubscription.updateMany).not.toHaveBeenCalled();
    expect(search.syncStore).not.toHaveBeenCalled();
    expect(cache.invalidateStore).not.toHaveBeenCalled();
  });

  describe('pago confirmado', () => {
    const intent = (over: any = {}) => ({ id: 'pi1', sellerId: 's1', subscriptionId: 'sub1', totalAmount: D(49), seller: { userId: 'u1' }, ...over });

    it('activa la suscripción pendiente desde ahora, reemplaza la vigente, cambia el plan y registra el pago', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      prisma.sellerSubscription.findUnique.mockResolvedValue({
        id: 'sub1', status: 'PENDING_PAYMENT', planId: 'pro', planOptionId: 'opt-pro-m', billingPeriod: 'MONTHLY', priceSnapshot: D(49), commissionSnapshot: D(6), plan: { name: 'Pro' },
      });
      const before = Date.now();
      await expect(service.handlePaid('pi1', { reference: 'BNB-9', amount: 49 })).resolves.toBe('PAID');

      expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith({ where: { id: 'pi1', status: 'AWAITING_PAYMENT' }, data: expect.objectContaining({ status: 'PAID' }) });
      // la suscripción anterior queda reemplazada (subir de plan es inmediato)
      expect(prisma.sellerSubscription.updateMany).toHaveBeenCalledWith({
        where: { sellerId: 's1', id: { not: 'sub1' }, status: { in: ['ACTIVE', 'GRACE'] } },
        data: expect.objectContaining({ status: 'CANCELLED' }),
      });
      expect(search.syncStore).toHaveBeenCalledWith('s1');
      expect(cache.invalidateStore).toHaveBeenCalledWith('s1');
      const upd = prisma.sellerSubscription.update.mock.calls[0][0].data;
      expect(upd.status).toBe('ACTIVE');
      expect(upd.currentPeriodStart.getTime()).toBeGreaterThanOrEqual(before);
      const days = (upd.currentPeriodEnd.getTime() - upd.currentPeriodStart.getTime()) / DAY;
      expect(days).toBeGreaterThanOrEqual(28);
      expect(days).toBeLessThanOrEqual(31);
      expect(prisma.sellerProfile.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { planId: 'pro' } });
      expect(prisma.paymentLog.create.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ eventType: 'SUBSCRIPTION_PAYMENT', sellerId: 's1', subscriptionPlanId: 'pro', idempotencyKey: 'subscription-pi1' }),
      );
    });

    it('renovación: el período nuevo empieza al terminar el actual (no se pierden días)', async () => {
      const end = new Date(Date.now() + 5 * DAY);
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ totalAmount: D(59) }));
      prisma.sellerSubscription.findUnique.mockResolvedValue({
        id: 'sub1', status: 'ACTIVE', planId: 'pro', planOptionId: 'opt-old', billingPeriod: 'MONTHLY', priceSnapshot: D(49), commissionSnapshot: D(6),
        currentPeriodStart: new Date(Date.now() - 25 * DAY), currentPeriodEnd: end, plan: { name: 'Pro' },
      });
      // el admin subió el precio: la renovación toma el snapshot de la opción vigente
      prisma.planOption.findFirst.mockResolvedValue({ id: 'opt-new', price: D(59), commissionPercentage: D(5) });
      await service.handlePaid('pi1', { reference: 'R', amount: 59 });
      const upd = prisma.sellerSubscription.update.mock.calls[0][0].data;
      expect(upd.currentPeriodEnd.getTime()).toBeGreaterThan(end.getTime() + 27 * DAY);
      expect(upd.priceSnapshot.toString()).toBe('59');
      expect(upd.commissionSnapshot.toString()).toBe('5');
      expect(upd.planOptionId).toBe('opt-new');
      // una renovación no cancela nada
      expect(prisma.sellerSubscription.updateMany).not.toHaveBeenCalled();
    });

    it('en GRACIA: renueva desde ahora si el período ya terminó', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      prisma.sellerSubscription.findUnique.mockResolvedValue({
        id: 'sub1', status: 'GRACE', planId: 'pro', planOptionId: 'o', billingPeriod: 'MONTHLY', priceSnapshot: D(49), commissionSnapshot: D(6),
        currentPeriodStart: new Date(Date.now() - 33 * DAY), currentPeriodEnd: new Date(Date.now() - 3 * DAY), plan: { name: 'Pro' },
      });
      const before = Date.now();
      await service.handlePaid('pi1', { reference: 'R', amount: 49 });
      const upd = prisma.sellerSubscription.update.mock.calls[0][0].data;
      expect(upd.status).toBe('ACTIVE');
      expect(upd.graceEndsAt).toBeNull();
      expect(upd.currentPeriodEnd.getTime()).toBeGreaterThan(before + 27 * DAY);
    });

    it('webhook duplicado o concurrente: no aplica dos veces', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.handlePaid('pi1', { reference: 'R', amount: 49 })).resolves.toBe('NOT_AWAITING');
      expect(prisma.sellerSubscription.update).not.toHaveBeenCalled();
      expect(prisma.paymentLog.create).not.toHaveBeenCalled();
    });

    it('pago tardío de un QR vencido: se activa igual (no hay stock que perder)', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ status: 'EXPIRED', seller: { userId: 'u1', deletedAt: null } }));
      prisma.sellerSubscription.findUnique.mockResolvedValue({
        id: 'sub1', status: 'CANCELLED', planId: 'pro', planOptionId: 'o', billingPeriod: 'ANNUAL', priceSnapshot: D(490), commissionSnapshot: D(3), plan: { name: 'Pro' },
      });
      await expect(service.reviveExpired('pi1', { reference: 'R', amount: 490 })).resolves.toEqual({ ok: true });
      expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith({ where: { id: 'pi1', status: 'EXPIRED' }, data: expect.objectContaining({ status: 'PAID' }) });
      const upd = prisma.sellerSubscription.update.mock.calls[0][0].data;
      expect(upd.status).toBe('ACTIVE');
      expect((upd.currentPeriodEnd.getTime() - upd.currentPeriodStart.getTime()) / DAY).toBeGreaterThanOrEqual(365);
    });

    it('pago tardío de una tienda eliminada: no se aplica (se devuelve)', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ status: 'EXPIRED', seller: { userId: 'u1', deletedAt: new Date() } }));
      await expect(service.reviveExpired('pi1', { reference: 'R', amount: 49 })).resolves.toEqual({ ok: false, reason: 'UNAVAILABLE' });
    });
  });

  describe('ciclo de vencimiento', () => {
    it('vence con renovación automática: pasa a GRACIA y avisa (mantiene la comisión)', async () => {
      prisma.sellerSubscription.findMany
        .mockResolvedValueOnce([{ id: 'sub1', autoRenew: true, cancelAtPeriodEnd: false, scheduledPlanOptionId: null, priceSnapshot: D(49), seller: { userId: 'u1' } }])
        .mockResolvedValue([]);
      await service.runLifecycle(new Date());
      expect(prisma.sellerSubscription.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'sub1', status: 'ACTIVE' }), data: expect.objectContaining({ status: 'GRACE' }) });
      expect(notifications.createNotification).toHaveBeenCalledWith('u1', 'Renueva tu plan', expect.any(String), 'PAYMENT', expect.any(String));
    });

    it('cancelada al fin del período: vence y la tienda cae al plan de respaldo', async () => {
      prisma.sellerSubscription.findMany
        .mockResolvedValueOnce([{ id: 'sub1', autoRenew: true, cancelAtPeriodEnd: true, scheduledPlanOptionId: null, priceSnapshot: D(49), seller: { userId: 'u1' } }])
        .mockResolvedValue([]);
      prisma.sellerSubscription.findUnique.mockResolvedValue({ id: 'sub1', sellerId: 's1', planId: 'pro', status: 'ACTIVE', scheduledPlanOption: null, seller: { userId: 'u1' } });
      prisma.subscriptionPlan.findUnique.mockResolvedValue({ fallbackPlanId: 'basico' });
      await service.runLifecycle(new Date());
      expect(prisma.sellerSubscription.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'sub1', status: 'ACTIVE' }), data: { status: 'EXPIRED', graceEndsAt: null } });
      expect(prisma.sellerProfile.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { planId: 'basico' } });
    });

    it('sin plan de respaldo: cae al plan por defecto', async () => {
      prisma.sellerSubscription.findUnique.mockResolvedValue({ id: 'sub1', sellerId: 's1', planId: 'pro', status: 'GRACE', scheduledPlanOption: null, seller: { userId: 'u1' } });
      await service.expire('sub1');
      expect(prisma.sellerProfile.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { planId: 'particular' } });
    });

    it('cambio programado a "solo comisión": al vencer pasa a ese plan', async () => {
      prisma.sellerSubscription.findUnique.mockResolvedValue({
        id: 'sub1', sellerId: 's1', planId: 'pro', status: 'ACTIVE', seller: { userId: 'u1' },
        scheduledPlanOption: { id: 'opt-none', isActive: true, billingPeriod: 'NONE', planId: 'particular', plan: { name: 'Particular' } },
      });
      await service.expire('sub1');
      expect(prisma.sellerProfile.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { planId: 'particular' } });
      expect(prisma.sellerSubscription.create).not.toHaveBeenCalled();
    });

    it('cambio programado a otro plan pago: deja la suscripción nueva pendiente de pago', async () => {
      prisma.sellerSubscription.findUnique.mockResolvedValue({
        id: 'sub1', sellerId: 's1', planId: 'pro', status: 'ACTIVE', seller: { userId: 'u1' },
        scheduledPlanOption: { id: 'opt-b', isActive: true, billingPeriod: 'MONTHLY', planId: 'basico', price: D(19), commissionPercentage: D(8), plan: { name: 'Básico' } },
      });
      await service.expire('sub1');
      expect(prisma.sellerSubscription.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ status: 'PENDING_PAYMENT', planOptionId: 'opt-b' }));
    });

    it('expirar dos veces no hace nada la segunda (reclamo atómico)', async () => {
      prisma.sellerSubscription.findUnique.mockResolvedValue({ id: 'sub1', sellerId: 's1', planId: 'pro', status: 'ACTIVE', scheduledPlanOption: null, seller: { userId: 'u1' } });
      prisma.sellerSubscription.updateMany.mockResolvedValue({ count: 0 });
      await service.expire('sub1');
      expect(prisma.sellerProfile.update).not.toHaveBeenCalled();
    });

    it('los avisos de renovación salen una sola vez', async () => {
      prisma.sellerSubscription.findMany
        .mockResolvedValueOnce([]) // vencidas
        .mockResolvedValueOnce([]) // gracia terminada
        .mockResolvedValueOnce([{ id: 'sub1', currentPeriodEnd: new Date(Date.now() + 3 * DAY), seller: { userId: 'u1' }, plan: { name: 'Pro' } }])
        .mockResolvedValueOnce([]);
      prisma.sellerSubscription.updateMany.mockResolvedValueOnce({ count: 0 }); // otra instancia ya avisó
      await service.runLifecycle(new Date());
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });
  });

  describe('asignación del admin', () => {
    it('sin cobro: ACTIVA con las fechas indicadas, reemplaza la vigente y no se renueva sola', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option({ billingPeriod: 'ANNUAL', price: D(490), commissionPercentage: D(2) }));
      const res: any = await service.assign('admin1', 's1', { planOptionId: 'opt', periodStart: '2026-10-13T00:00:00Z', periodEnd: '2027-04-13T00:00:00Z' } as any);
      const data = prisma.sellerSubscription.create.mock.calls[0][0].data;
      expect(data).toEqual(expect.objectContaining({ status: 'ACTIVE', assignedById: 'admin1', autoRenew: false, commissionSnapshot: D(2) }));
      expect(data.currentPeriodEnd.toISOString()).toBe('2027-04-13T00:00:00.000Z');
      expect(intents.generateQr).not.toHaveBeenCalled();
      expect(res.message).toContain('sin cobro');
    });

    it('con cobro: genera el QR para la tienda', async () => {
      prisma.planOption.findUnique.mockResolvedValue(option());
      await service.assign('admin1', 's1', { planOptionId: 'opt-pro-m', charge: true } as any);
      expect(intents.generateQr).toHaveBeenCalled();
      expect(prisma.sellerSubscription.create.mock.calls[0][0].data.assignedById).toBe('admin1');
    });
  });
});
