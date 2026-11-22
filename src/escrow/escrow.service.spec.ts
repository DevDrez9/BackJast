import { ProductCacheService } from '../products/product-cache.service';
import { Test, TestingModule } from '@nestjs/testing';
import { EscrowService } from './escrow.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { getQueueToken } from '@nestjs/bull';
import { PaymentStatus, Prisma } from '@prisma/client';
import * as encryption from '../utils/encryption.util';

import { NotificationsService } from '../notifications/notifications.service';

describe('EscrowService', () => {
  let service: EscrowService;
  let prisma: any;
  let payments: any;
  let queue: any;
  let notifications: any;
  let intents: any;

  beforeEach(async () => {
    prisma = {
      orderTicket: { findMany: jest.fn(), updateMany: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
      supportTicket: { create: jest.fn() },
      $transaction: jest.fn(),
      paymentLog: { create: jest.fn(), findMany: jest.fn(), update: jest.fn() },
      product: { update: jest.fn() },
      paymentIntent: { findMany: jest.fn().mockResolvedValue([]) },
      // Plan vigente de la tienda (solo comisión 5 %): se usa en órdenes viejas sin snapshot
      sellerProfile: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'seller1',
          plan: { id: 'p', code: 'PARTICULAR', name: 'Particular', salesLimitPerPeriod: 10, activeProductsLimit: null, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: new Prisma.Decimal('5.00') }] },
        }),
      },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    intents = { releaseUnpaid: jest.fn().mockResolvedValue(true) };
    payments = { createPayout: jest.fn() };
    queue = { add: jest.fn(), removeRepeatable: jest.fn().mockResolvedValue(null) };
    notifications = { createNotification: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EscrowService,
        { provide: ProductCacheService, useValue: { invalidate: jest.fn() } },
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentsService, useValue: payments },
        { provide: PaymentIntentsService, useValue: intents },
        { provide: getQueueToken('escrow'), useValue: queue },
        { provide: NotificationsService, useValue: notifications }
      ],
    }).compile();

    service = module.get<EscrowService>(EscrowService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('excluye las órdenes coordinadas de ambas tareas de escrow', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([]);
    await service.releaseStuckEscrows({} as never);
    await service.releaseEscrowFunds({} as never);
    expect(prisma.orderTicket.findMany).toHaveBeenCalledTimes(2);
    for (const [query] of prisma.orderTicket.findMany.mock.calls) {
      expect(query.where.fulfillmentMode).toEqual({ not: 'COORDINATED' });
    }
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('el job Bull delega la liberación del intent', async () => {
    await service.releaseUnpaid({ data: { intentId: 'qr-1' } } as never);
    expect(intents.releaseUnpaid).toHaveBeenCalledWith('qr-1');
  });

  it('should process payout and calculate commission', async () => {
    const mockOrder = {
      id: 'ORD-123',
      paymentStatus: PaymentStatus.PROCESSING_PAYOUT,
      totalAmount: new Prisma.Decimal('100.00'),
      product: {
        seller: {
          id: 'seller1',
          accountNumber: 'enc-acc',
          bankCode: 'enc-code',
          storeName: 'MyStore',
          subscription: { commissionPercentage: new Prisma.Decimal('5.00') } // 5%
        }
      }
    };
    prisma.orderTicket.findUnique.mockResolvedValue(mockOrder);
    
    // Mock decrypt
    jest.spyOn(encryption, 'decrypt').mockImplementation((val) => val === 'enc-acc' ? '12345' : '999');

    prisma.$transaction.mockResolvedValue([{ id: 'log-1' }]);

    await service.processPayout({ data: { orderId: 'ORD-123' }, attemptsMade: 1, opts: { attempts: 5 } } as any);

    // 100 - 5% = 95
    expect(payments.createPayout).toHaveBeenCalledWith(
      95,
      'payout-ORD-123',
      '12345',
      '999',
      'MyStore',
      '000000',
      'Pago de venta ORD-ORD-123'
    );
  });

  it.each([[3, 194], [0, 200]])('usa la comisión de la orden (%s%%) y paga %s Bs de productos', async (commission, payout) => {
    prisma.orderTicket.findUnique.mockResolvedValue({
      id: 'ORD-9',
      paymentStatus: PaymentStatus.PROCESSING_PAYOUT,
      totalAmount: new Prisma.Decimal('200.00'),
      commissionPercentage: new Prisma.Decimal(commission),
      serviceFeeAmount: new Prisma.Decimal(2),
      product: {
        seller: {
          id: 'seller1',
          accountNumber: 'enc-acc',
          bankCode: 'enc-code',
          storeName: 'MyStore',
          subscription: { commissionPercentage: new Prisma.Decimal('5.00') }, // plan actual
        },
      },
    });
    jest.spyOn(encryption, 'decrypt').mockImplementation((val) => (val === 'enc-acc' ? '12345' : '999'));
    prisma.$transaction.mockResolvedValue([{ id: 'log-1' }]);

    await service.processPayout({ data: { orderId: 'ORD-9' }, attemptsMade: 1, opts: { attempts: 5 } } as any);

    expect(payments.createPayout).toHaveBeenCalledWith(payout, 'payout-ORD-9', '12345', '999', 'MyStore', '000000', 'Pago de venta ORD-ORD-9');
  });

  it('should fallback to HELD_IN_ESCROW on max attempts fail', async () => {
    const mockOrder = {
      id: 'ORD-123',
      paymentStatus: PaymentStatus.PROCESSING_PAYOUT,
      totalAmount: new Prisma.Decimal('100.00'),
      product: {
        seller: {
          id: 'seller1',
          accountNumber: 'enc-acc',
          bankCode: 'enc-code',
          storeName: 'MyStore',
          subscription: { commissionPercentage: new Prisma.Decimal('5.00') }
        }
      }
    };
    prisma.orderTicket.findUnique.mockResolvedValue(mockOrder);
    payments.createPayout.mockRejectedValue(new Error('Gateway error'));

    // Attempts made = 4, opts.attempts = 5. So this is the 5th attempt (it failed), meaning it reached max.
    await expect(service.processPayout({ data: { orderId: 'ORD-123' }, attemptsMade: 4, opts: { attempts: 5 } } as any)).rejects.toThrow();

    // Queda retenida y MARCADA como fallida: el cron ya no la reintenta sola
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
      where: { id: 'ORD-123', paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
      data: expect.objectContaining({ paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailureCode: 'GATEWAY_ERROR', payoutFailedAt: expect.any(Date) }),
    });
  });

  describe('releaseStuckEscrows', () => {
    const stuckOrder = {
      id: 'ORD-123',
      buyerId: 'buyerProfile1',
      createdAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000), // 15 días: supera los 14 de un envío local
      buyer: { userId: 'buyerUser1' },
      product: { seller: { userId: 'sellerUser1' } },
      shipment: { isIntercity: false, estimatedDays: 0 },
    };

    beforeEach(() => {
      prisma.$transaction.mockImplementation(async (cb: any) => cb(prisma));
    });

    it('disputa la orden y crea el ticket a nombre del User comprador (no del BuyerProfile)', async () => {
      prisma.orderTicket.findMany.mockResolvedValue([stuckOrder]);
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });

      await service.releaseStuckEscrows({} as any);

      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'ORD-123', paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { paymentStatus: PaymentStatus.DISPUTED },
      });
      expect(prisma.supportTicket.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ creatorId: 'buyerUser1', relatedEntityId: 'ORD-123', entityType: 'ORDER' }),
      });
      expect(notifications.createNotification).toHaveBeenCalledWith('buyerUser1', expect.any(String), expect.any(String), 'ORDER', '/orders/ORD-123');
      expect(notifications.createNotification).toHaveBeenCalledWith('sellerUser1', expect.any(String), expect.any(String), 'ORDER', '/orders/ORD-123');
    });

    it('disputa y ticket van en la misma transacción: si el ticket falla, el error no corta el resto del lote', async () => {
      prisma.orderTicket.findMany.mockResolvedValue([stuckOrder, { ...stuckOrder, id: 'ORD-456' }]);
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.supportTicket.create.mockRejectedValueOnce(new Error('FK violation')).mockResolvedValueOnce({ id: 't2' });

      await service.releaseStuckEscrows({} as any);

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(prisma.supportTicket.create).toHaveBeenCalledTimes(2);
      // Solo la orden cuyo ticket se creó notifica (2 notificaciones: comprador y vendedor)
      expect(notifications.createNotification).toHaveBeenCalledTimes(2);
    });

    it('no crea ticket si otra instancia ya reclamó la orden', async () => {
      prisma.orderTicket.findMany.mockResolvedValue([stuckOrder]);
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 0 });

      await service.releaseStuckEscrows({} as any);

      expect(prisma.supportTicket.create).not.toHaveBeenCalled();
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('local: no disputa antes de 14 días; interciudad: espera los días estimados + 7', async () => {
      const day = 24 * 60 * 60 * 1000;
      prisma.orderTicket.findMany.mockResolvedValue([
        { ...stuckOrder, id: 'LOCAL-10D', createdAt: new Date(Date.now() - 10 * day) },
        { ...stuckOrder, id: 'INTER-8D', createdAt: new Date(Date.now() - 8 * day), shipment: { isIntercity: true, estimatedDays: 3 } },
        { ...stuckOrder, id: 'INTER-11D', createdAt: new Date(Date.now() - 11 * day), shipment: { isIntercity: true, estimatedDays: 3 } },
      ]);
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });

      await service.releaseStuckEscrows({} as any);

      const disputed = prisma.orderTicket.updateMany.mock.calls.map((c: any) => c[0].where.id);
      expect(disputed).toEqual(['INTER-11D']);
    });
  });

  describe('cancelAbandonedOrders (QR único por checkout)', () => {
    it('libera cada PaymentIntent vencido con releaseUnpaid', async () => {
      prisma.paymentIntent.findMany.mockResolvedValue([{ id: 'pi1' }, { id: 'pi2' }]);
      prisma.paymentLog.findMany.mockResolvedValue([]);

      await service.cancelAbandonedOrders({} as any);

      expect(prisma.paymentIntent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ status: 'AWAITING_PAYMENT' }) }),
      );
      expect(intents.releaseUnpaid).toHaveBeenCalledWith('pi1');
      expect(intents.releaseUnpaid).toHaveBeenCalledWith('pi2');
    });

    it('un fallo en un intent no corta el resto del lote', async () => {
      prisma.paymentIntent.findMany.mockResolvedValue([{ id: 'pi1' }, { id: 'pi2' }]);
      prisma.paymentLog.findMany.mockResolvedValue([]);
      intents.releaseUnpaid.mockRejectedValueOnce(new Error('db')).mockResolvedValueOnce(true);

      await service.cancelAbandonedOrders({} as any);

      expect(intents.releaseUnpaid).toHaveBeenCalledTimes(2);
    });
  });

  it('should cancel abandoned subscription payments', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([]);
    prisma.paymentLog.findMany.mockResolvedValue([{ id: 'sub-log-1' }]);

    await service.cancelAbandonedOrders({} as any);

    expect(prisma.paymentLog.update).toHaveBeenCalledWith({
      where: { id: 'sub-log-1' },
      data: { eventType: 'SUBSCRIPTION_EXPIRED' }
    });
  });
});
