import { ProductCacheService } from '../products/product-cache.service';
import type { Cache } from 'cache-manager';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PaymentIntentsService, money } from './payment-intents.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from './payments.service';

/**
 * Reembolsos contra un QR compartido por varias órdenes: nunca devolver más
 * de lo cobrado, y revertir la reserva si la pasarela falla.
 */
describe('PaymentIntentsService', () => {
  let service: PaymentIntentsService;
  let prisma: any;
  let payments: any;

  const deleteDetail = jest.fn();

  beforeEach(async () => {
    deleteDetail.mockReset().mockResolvedValue(true);
    prisma = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      paymentIntent: { updateMany: jest.fn() },
      orderTicket: { findMany: jest.fn(), updateMany: jest.fn() },
      chatSession: { updateMany: jest.fn() },
      product: { update: jest.fn() },
      featuredPlacement: { updateMany: jest.fn() },
      sellerSubscription: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      offer: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUnique: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    payments = { createRefund: jest.fn().mockResolvedValue({ ok: true }), generateQr: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentIntentsService,
        { provide: ProductCacheService, useValue: new ProductCacheService({ del: deleteDetail } as unknown as Cache) },
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentsService, useValue: payments },
      ],
    }).compile();
    service = module.get(PaymentIntentsService);
  });

  /** Valores interpolados en el SQL de $executeRaw (tagged template). */
  const sqlValues = (call: number) => prisma.$executeRaw.mock.calls[call].slice(1);
  const sqlText = (call: number) => prisma.$executeRaw.mock.calls[call][0].join('?');

  describe('refund', () => {
    it('reserva el monto de forma atómica (sin superar el total) y luego llama a la pasarela con el id del intent', async () => {
      await service.refund('pi1', 40, 'nota', 'key-1');

      // Tope: lo cobrado menos la tarifa de servicio (no se devuelve en disputas)
      expect(sqlText(0)).toContain('"refundedAmount" + ? <= "totalAmount" - "serviceFeeAmount"');
      expect(sqlText(0)).toContain(`"status" IN ('PAID', 'PARTIALLY_REFUNDED')`);
      expect(sqlValues(0).map(String)).toContain('40');
      expect(payments.createRefund).toHaveBeenCalledWith('pi1', 40, 'nota', 'key-1');
    });

    it('rechaza si el reembolso supera lo cobrado (la reserva no afecta filas) y no llama a la pasarela', async () => {
      prisma.$executeRaw.mockResolvedValueOnce(0);
      await expect(service.refund('pi1', 999, 'n', 'k')).rejects.toThrow(BadRequestException);
      expect(payments.createRefund).not.toHaveBeenCalled();
    });

    it('si la pasarela falla, revierte la reserva y propaga el error', async () => {
      payments.createRefund.mockRejectedValue(new Error('gateway'));
      await expect(service.refund('pi1', 40, 'n', 'k')).rejects.toThrow('gateway');
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(sqlText(1)).toContain('"refundedAmount" - ?');
    });

    it('la tarifa de servicio nunca entra en un reembolso: el intent queda REFUNDED al devolver todo menos la tarifa', async () => {
      await service.refund('pi1', 40, 'n', 'k');
      expect(sqlText(0)).toContain('>= "totalAmount" - "serviceFeeAmount"');
      expect(sqlText(0)).toMatch(/THEN 'REFUNDED' ELSE 'PARTIALLY_REFUNDED'/);
    });

    it('rechaza montos <= 0', async () => {
      await expect(service.refund('pi1', 0, 'n', 'k')).rejects.toThrow('El monto a reembolsar debe ser mayor a 0');
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('redondea a 2 decimales', async () => {
      await service.refund('pi1', 10.005, 'n', 'k');
      expect(payments.createRefund).toHaveBeenCalledWith('pi1', 10.01, 'n', 'k');
    });
  });

  describe('releaseUnpaid: suscripción pendiente', () => {
    it('un QR de plan que vence cancela la suscripción pendiente (no toca una vigente que se estaba renovando)', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.findMany.mockResolvedValue([]);
      await service.releaseUnpaid('pi-sub');
      expect(prisma.sellerSubscription.updateMany).toHaveBeenCalledWith({
        where: { status: 'PENDING_PAYMENT', paymentIntents: { some: { id: 'pi-sub' } } },
        data: expect.objectContaining({ status: 'CANCELLED' }),
      });
    });
  });

  describe('releaseUnpaid (QR vencido o cancelado)', () => {
    it('expira el intent, pasa cada orden a REFUNDED y devuelve el stock reservado', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.findMany.mockResolvedValue([
        { id: 'o1', productId: 'p1', quantity: 2 },
        { id: 'o2', productId: 'p2', quantity: 1 },
      ]);
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });

      prisma.$transaction.mockImplementationOnce(async (callback: any) => {
        const result = await callback(prisma);
        expect(deleteDetail).not.toHaveBeenCalled();
        return result;
      });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      deleteDetail.mockRejectedValueOnce(new Error('Redis no disponible'));
      try {
        await expect(service.releaseUnpaid('pi1')).resolves.toBe(true);
        expect(deleteDetail.mock.calls).toEqual([['/products/p1'], ['/products/p2']]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('p1'), expect.any(Error));
      } finally {
        warn.mockRestore();
      }

      expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith({
        where: { id: 'pi1', status: 'AWAITING_PAYMENT' },
        data: { status: 'EXPIRED' },
      });
      expect(prisma.product.update).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: { stockReserved: { decrement: 2 }, stockAvailable: { increment: 2 } },
      });
      expect(prisma.product.update).toHaveBeenCalledTimes(2);
      expect(prisma.featuredPlacement.updateMany).toHaveBeenCalledWith({
        where: { paymentIntentId: 'pi1', status: 'AWAITING_PAYMENT' },
        data: { status: 'CANCELLED' },
      });
    });

    it.each(['PENDING', 'EXPIRED'])('devuelve el stock y deja la tarjeta en %s', async (status) => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1', productId: 'p1', quantity: 2, sourceSaleOfferId: 'offer' }]);
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.chatSession = { updateMany: jest.fn() };
      prisma.productVariant = { update: jest.fn() };
      prisma.message = { create: jest.fn() };
      prisma.saleOffer = {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'offer', chatSessionId: 'chat', variantId: 'variant',
          expiresAt: new Date(Date.now() + (status === 'PENDING' ? 10000 : -10000)),
        }),
        update: jest.fn(),
      };
      await expect(service.releaseUnpaid('pi1')).resolves.toBe(true);
      expect(prisma.chatSession.updateMany).toHaveBeenCalledWith({ where: { orderId: 'o1' }, data: { orderId: null, ...(status === 'EXPIRED' ? { buyerArchivedAt: null, sellerArchivedAt: null, stage: 'VENTA_CONCLUIDA' } : {}) } });
      expect(prisma.saleOffer.update).toHaveBeenCalledWith({ where: { id: 'offer' }, data: { orderId: null, status } });
      expect(prisma.productVariant.update).toHaveBeenCalledWith({
        where: { id: 'variant' }, data: { stockAvailable: { increment: 2 }, stockReserved: { decrement: 2 } },
      });
      expect(prisma.message.create).toHaveBeenCalledTimes(status === 'EXPIRED' ? 1 : 0);
    });

    it('es idempotente: si el intent ya no esperaba pago no toca órdenes ni stock', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.releaseUnpaid('pi1')).resolves.toBe(false);
      expect(prisma.orderTicket.findMany).not.toHaveBeenCalled();
      expect(prisma.product.update).not.toHaveBeenCalled();
    });

    it('no devuelve stock de una orden que otro proceso ya movió', async () => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1', productId: 'p1', quantity: 2 }]);
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 0 });
      await service.releaseUnpaid('pi1');
      expect(prisma.product.update).not.toHaveBeenCalled();
    });
  });

  describe('releaseUnpaid: cancelado y ofertas', () => {
    beforeEach(() => {
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
    });

    it('una cancelación deja el intent CANCELLED (un pago tardío se devolverá, no se recupera)', async () => {
      prisma.orderTicket.findMany.mockResolvedValue([]);
      await service.releaseUnpaid('pi1', 'CANCELLED');
      expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith({ where: { id: 'pi1', status: 'AWAITING_PAYMENT' }, data: { status: 'CANCELLED' } });
    });

    it('devuelve el cupo de la oferta y la reactiva si se había agotado por esa venta', async () => {
      prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1', productId: 'p1', quantity: 2, offerId: 'off1' }]);
      prisma.offer.findUnique.mockResolvedValue({ id: 'off1', productId: 'p1', status: 'SOLD_OUT', unitsSold: 8, salesLimit: 10, endsAt: null, deletedAt: null });

      await service.releaseUnpaid('pi1');

      expect(prisma.offer.updateMany).toHaveBeenCalledWith({ where: { id: 'off1', unitsSold: { gte: 2 } }, data: { unitsSold: { decrement: 2 } } });
      expect(prisma.offer.update).toHaveBeenCalledWith({ where: { id: 'off1' }, data: { status: 'ACTIVE' } });
    });

    it('no reactiva una oferta vencida ni pisa otra oferta activa del producto', async () => {
      prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1', productId: 'p1', quantity: 1, offerId: 'off1' }]);
      prisma.offer.findUnique.mockResolvedValue({ id: 'off1', productId: 'p1', status: 'SOLD_OUT', unitsSold: 4, salesLimit: 5, endsAt: new Date(Date.now() - 1000), deletedAt: null });
      await service.releaseUnpaid('pi1');
      expect(prisma.offer.update).not.toHaveBeenCalled();

      prisma.offer.findUnique.mockResolvedValue({ id: 'off1', productId: 'p1', status: 'SOLD_OUT', unitsSold: 4, salesLimit: 5, endsAt: null, deletedAt: null });
      prisma.offer.count.mockResolvedValue(1);
      await service.releaseUnpaid('pi1');
      expect(prisma.offer.update).not.toHaveBeenCalled();
    });
  });

  it('money() redondea half-up a 2 decimales', () => {
    expect(money('1.005').toString()).toBe('1.01');
    expect(money(new Prisma.Decimal('99.994')).toString()).toBe('99.99');
  });
});

describe('Programación del vencimiento individual', () => {
  it('encola una liberación idempotente cinco segundos después del vencimiento', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(20_000);
    try {
      const queue = { add: jest.fn() };
      const service = new PaymentIntentsService({} as never, {} as never, {} as never, queue as never);
      await service.scheduleRelease('qr-1', new Date(40_000));
      expect(queue.add).toHaveBeenCalledWith('releaseUnpaid', { intentId: 'qr-1' }, expect.objectContaining({
        jobId: 'release-unpaid-qr-1', delay: 25_000,
      }));
    } finally {
      clock.mockRestore();
    }
  });
});

describe('Stock de ventas en un live al vencer el QR', () => {
  it('notifica el estado solo después de devolver el stock', async () => {
    const publish = jest.fn();
    const tx = {
      paymentIntent: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      orderTicket: {
        findMany: jest.fn().mockResolvedValue([{ id: 'order', liveId: 'live', productId: 'product', quantity: 1 }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      chatSession: { updateMany: jest.fn() },
      product: { update: jest.fn() },
      featuredPlacement: { updateMany: jest.fn() },
      sellerSubscription: { updateMany: jest.fn() },
    };
    const prisma = { $transaction: async (fn: (data: typeof tx) => Promise<boolean>) => fn(tx) };
    const service = new PaymentIntentsService(
      prisma as never, {} as never, { invalidate: jest.fn() } as never, undefined, { publish } as never,
    );
    await expect(service.releaseUnpaid('intent')).resolves.toBe(true);
    expect(tx.chatSession.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ orderId: 'order' }),
      data: { stage: 'VENTA_CONCLUIDA' },
    });
    expect(tx.product.update.mock.invocationCallOrder[0]).toBeLessThan(publish.mock.invocationCallOrder[0]);
    expect(publish).toHaveBeenCalledWith([{ liveId: 'live', productId: 'product' }]);
  });
});
