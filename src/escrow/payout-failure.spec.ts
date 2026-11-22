import { Prisma, PaymentStatus } from '@prisma/client';
import { EscrowService } from './escrow.service';
import { parsePayoutKey, payoutKey } from './payout-key.util';
import * as encryption from '../utils/encryption.util';

/**
 * Pago a la tienda (payout) después de un rechazo, sin cuenta o con error de la
 * pasarela: sin bucle del cron, sin reutilizar una clave rechazada y sin pagar
 * dos veces.
 */
describe('Payout fallido (sin bucle, sin pago doble)', () => {
  let prisma: any;
  let payments: any;
  let queue: any;
  let notifications: any;
  let service: EscrowService;

  const order = (over: any = {}) => ({
    id: 'o1',
    paymentStatus: PaymentStatus.PROCESSING_PAYOUT,
    totalAmount: new Prisma.Decimal('100'),
    commissionPercentage: new Prisma.Decimal('5'),
    payoutAttempt: 1,
    product: { seller: { id: 's1', userId: 'sellerUser', accountNumber: 'enc-acc', bankCode: 'enc-code', storeName: 'Tienda' } },
    ...over,
  });

  beforeEach(() => {
    prisma = {
      orderTicket: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      paymentLog: { create: jest.fn().mockResolvedValue({}) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
      $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
    };
    payments = { createPayout: jest.fn().mockResolvedValue({}) };
    queue = { add: jest.fn() };
    notifications = { createNotification: jest.fn() };
    service = new EscrowService(prisma, payments, {} as any, notifications, queue, { invalidate: jest.fn() } as any);
    jest.spyOn(encryption, 'decrypt').mockImplementation((v: string) => (v === 'enc-acc' ? '12345' : '999'));
  });

  afterEach(() => jest.restoreAllMocks());

  describe('claves', () => {
    it('intento 1 conserva el formato histórico; los siguientes llevan -r<n>', () => {
      expect(payoutKey('o1', 1)).toBe('payout-o1');
      expect(payoutKey('o1', undefined)).toBe('payout-o1');
      expect(payoutKey('o1', 3)).toBe('payout-o1-r3');
    });

    it('se leen del webhook (también con ids uuid)', () => {
      const id = '98440abc-1111-2222-3333-444455556666';
      expect(parsePayoutKey(`payout-${id}`)).toEqual({ orderId: id, attempt: 1 });
      expect(parsePayoutKey(`payout-${id}-r2`)).toEqual({ orderId: id, attempt: 2 });
      expect(parsePayoutKey('payout-ORD-1')).toEqual({ orderId: 'ORD-1', attempt: 1 });
      expect(parsePayoutKey('otra-cosa')).toBeNull();
    });
  });

  describe('cron de liberación', () => {
    it('no toma órdenes con el pago fallido', async () => {
      await service.releaseEscrowFunds({} as any);
      expect(prisma.orderTicket.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: null }),
      });
    });

    it('el reclamo atómico también excluye las fallidas', async () => {
      prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1' }]);
      await service.releaseEscrowFunds({} as any);
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: null },
        data: { paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
      });
      expect(queue.add).toHaveBeenCalledWith('processPayout', { orderId: 'o1' }, expect.any(Object));
    });
  });

  describe('processPayout', () => {
    it('usa la clave del intento vigente', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ payoutAttempt: 2 }));
      await service.processPayout({ data: { orderId: 'o1' }, attemptsMade: 0, opts: { attempts: 5 } } as any);
      expect(payments.createPayout).toHaveBeenCalledWith(95, 'payout-o1-r2', '12345', '999', 'Tienda', '000000', 'Pago de venta ORD-o1');
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ idempotencyKey: 'payout-o1-r2', eventType: 'PAYOUT_INITIATED' }) });
    });

    it('sin cuenta bancaria: no llama a la pasarela, no reintenta y avisa a la tienda', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ product: { seller: { id: 's1', userId: 'sellerUser', accountNumber: null, storeName: 'T' } } }));
      await expect(service.processPayout({ data: { orderId: 'o1' }, attemptsMade: 0, opts: { attempts: 5 } } as any)).resolves.toBeUndefined();
      expect(payments.createPayout).not.toHaveBeenCalled();
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
        data: expect.objectContaining({ paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailureCode: 'NO_BANK_ACCOUNT' }),
      });
      expect(notifications.createNotification).toHaveBeenCalledWith('sellerUser', 'Configura tu cuenta bancaria', expect.any(String), 'PAYMENT');
    });

    it('reintento de la cola con la misma clave: el log duplicado no rompe el pago', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      prisma.$transaction.mockRejectedValue({ code: 'P2002' });
      await expect(service.processPayout({ data: { orderId: 'o1' }, attemptsMade: 1, opts: { attempts: 5 } } as any)).resolves.toBeUndefined();
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });

    it('error de la pasarela antes del último intento: solo relanza (backoff), no marca', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      payments.createPayout.mockRejectedValue(new Error('timeout'));
      await expect(service.processPayout({ data: { orderId: 'o1' }, attemptsMade: 1, opts: { attempts: 5 } } as any)).rejects.toThrow('timeout');
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });

    it('último intento fallido: GATEWAY_ERROR y aviso al admin (no a la tienda)', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      payments.createPayout.mockRejectedValue(new Error('timeout'));
      await expect(service.processPayout({ data: { orderId: 'o1' }, attemptsMade: 4, opts: { attempts: 5 } } as any)).rejects.toThrow();
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
        data: expect.objectContaining({ payoutFailureCode: 'GATEWAY_ERROR', payoutFailureReason: 'timeout' }),
      });
      expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Pago a tienda fallido', expect.any(String), 'PAYMENT');
      expect(notifications.createNotification).not.toHaveBeenCalledWith('sellerUser', expect.anything(), expect.anything(), expect.anything());
    });
  });

  describe('reintento del admin', () => {
    it('REJECTED: intento nuevo (clave nueva)', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: new Date(), payoutFailureCode: 'REJECTED' });
      await expect(service.retryFailedPayout('o1')).resolves.toBe(true);
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: { not: null } },
        data: { paymentStatus: PaymentStatus.PROCESSING_PAYOUT, payoutFailedAt: null, payoutFailureCode: null, payoutFailureReason: null, payoutAttempt: { increment: 1 } },
      });
      expect(queue.add).toHaveBeenCalledWith('processPayout', { orderId: 'o1' }, expect.any(Object));
    });

    it('GATEWAY_ERROR: misma clave (la pasarela deduplica, no paga dos veces)', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: new Date(), payoutFailureCode: 'GATEWAY_ERROR' });
      await service.retryFailedPayout('o1');
      expect(prisma.orderTicket.updateMany.mock.calls[0][0].data).not.toHaveProperty('payoutAttempt');
    });

    it('una orden sin falla (o ya liberada) no se reintenta', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: null, payoutFailureCode: null });
      await expect(service.retryFailedPayout('o1')).resolves.toBe(false);
      prisma.orderTicket.findUnique.mockResolvedValue({ paymentStatus: PaymentStatus.RELEASED_TO_SELLER, payoutFailedAt: new Date() });
      await expect(service.retryFailedPayout('o1')).resolves.toBe(false);
      expect(queue.add).not.toHaveBeenCalled();
    });
  });

  it('releaseNow (resolución de disputa) tras un rechazo abre intento nuevo', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue({ payoutFailureCode: 'REJECTED' });
    await service.releaseNow('o1');
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', paymentStatus: { in: [PaymentStatus.HELD_IN_ESCROW, PaymentStatus.DISPUTED] } },
      data: expect.objectContaining({ paymentStatus: PaymentStatus.PROCESSING_PAYOUT, payoutAttempt: { increment: 1 }, payoutFailedAt: null }),
    });
  });
});
