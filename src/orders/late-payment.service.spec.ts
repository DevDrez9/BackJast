import { Test } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LatePaymentService, LATE_PAYMENT_CLAIM_DAYS } from './late-payment.service';
import { CheckoutSettlementService } from './checkout-settlement.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FeaturedService } from '../featured/featured.service';
import { SubscriptionsService } from '../plans/subscriptions.service';

/**
 * Verificación manual de QR vencidos: el usuario reporta que pagó su ÚLTIMO
 * QR vencido y un admin, tras revisar la pasarela, lo verifica (recupera la
 * compra o devuelve el dinero) o rechaza el reporte.
 */
describe('LatePaymentService (QR vencidos: reporte y verificación manual)', () => {
  let service: LatePaymentService;
  let prisma: any;
  let payments: any;
  let settlement: any;
  let featured: any;
  let notifications: any;

  const HOUR = 60 * 60 * 1000;
  const intent = (over: any = {}) => ({
    id: 'pi1',
    purpose: 'CHECKOUT',
    status: 'EXPIRED',
    totalAmount: new Prisma.Decimal('265'),
    qrExpiresAt: new Date(Date.now() - 2 * HOUR),
    buyerId: 'b1',
    sellerId: null,
    buyer: { userId: 'buyerUser' },
    seller: null,
    ...over,
  });

  beforeEach(async () => {
    prisma = {
      paymentIntent: { findUnique: jest.fn(), findFirst: jest.fn() },
      paymentLog: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      supportTicket: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 't1', status: 'OPEN' }),
        updateMany: jest.fn(),
      },
      buyerProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'buyerUser' }) },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'sellerUser' }) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
    };
    payments = { createRefund: jest.fn() };
    settlement = { confirmPayment: jest.fn(), reviveExpired: jest.fn() };
    featured = { handlePaid: jest.fn(), reviveExpired: jest.fn() };
    notifications = { createNotification: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        LatePaymentService,
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentsService, useValue: payments },
        { provide: NotificationsService, useValue: notifications },
        { provide: CheckoutSettlementService, useValue: settlement },
        { provide: FeaturedService, useValue: featured },
        { provide: SubscriptionsService, useValue: { handlePaid: jest.fn(), reviveExpired: jest.fn() } },
      ],
    }).compile();
    service = module.get(LatePaymentService);
  });

  describe('reportPayment (el comprador dice que pagó)', () => {
    it('crea un ticket PAYMENT para su último QR vencido y avisa a los admins', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      prisma.paymentIntent.findFirst.mockResolvedValue({ id: 'pi1' });

      const res = await service.reportPayment('buyerUser', 'pi1', { reference: 'BNB-9', receiptUrl: 'http://x/r.webp' });

      expect(prisma.supportTicket.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ creatorId: 'buyerUser', entityType: 'PAYMENT', relatedEntityId: 'pi1', imageUrls: ['http://x/r.webp'] }),
      });
      expect(prisma.supportTicket.create.mock.calls[0][0].data.reason).toContain('BNB-9');
      expect(notifications.createNotification).toHaveBeenCalledWith('admin1', 'Pago por verificar', expect.any(String), 'PAYMENT', '/admin/payment-intents/pi1');
      expect(res).toEqual({ ticketId: 't1', paymentIntentId: 'pi1', status: 'OPEN' });
    });

    it('solo el ÚLTIMO QR vencido se puede reportar', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      prisma.paymentIntent.findFirst.mockResolvedValue({ id: 'pi-mas-nuevo' });
      await expect(service.reportPayment('buyerUser', 'pi1', {})).rejects.toThrow('Solo puedes reportar el pago de tu último QR vencido');
      expect(prisma.supportTicket.create).not.toHaveBeenCalled();
    });

    it('no se puede reportar un pago ajeno', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      await expect(service.reportPayment('otro', 'pi1', {})).rejects.toThrow(ForbiddenException);
    });

    it('en un destacado el dueño es la tienda', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ purpose: 'FEATURED', buyerId: null, sellerId: 's1', buyer: null, seller: { userId: 'sellerUser' } }));
      prisma.paymentIntent.findFirst.mockResolvedValue({ id: 'pi1' });
      await expect(service.reportPayment('sellerUser', 'pi1', {})).resolves.toEqual(expect.objectContaining({ paymentIntentId: 'pi1' }));
    });

    it.each([
      [{ status: 'PAID' }, 'Este pago ya fue confirmado'],
      [{ status: 'AWAITING_PAYMENT', qrExpiresAt: new Date(Date.now() + HOUR) }, 'El QR todavía está vigente'],
      [{ qrExpiresAt: new Date(Date.now() - (LATE_PAYMENT_CLAIM_DAYS + 1) * 24 * HOUR) }, `Pasaron más de ${LATE_PAYMENT_CLAIM_DAYS} días`],
    ])('rechaza el reporte (%o)', async (over, msg) => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent(over));
      await expect(service.reportPayment('buyerUser', 'pi1', {})).rejects.toThrow(msg);
    });

    it('no duplica reportes abiertos ni reporta un pago ya procesado', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      prisma.supportTicket.findFirst.mockResolvedValueOnce({ id: 'abierto' });
      await expect(service.reportPayment('buyerUser', 'pi1', {})).rejects.toThrow('Ya reportaste este pago');

      prisma.paymentLog.findFirst.mockResolvedValueOnce({ eventType: 'LATE_PAYMENT_REFUNDED' });
      await expect(service.reportPayment('buyerUser', 'pi1', {})).rejects.toThrow('Ya procesamos un pago para este QR');
    });
  });

  describe('lastExpired', () => {
    it('devuelve el último QR vencido y si se puede reportar', async () => {
      prisma.paymentIntent.findFirst.mockResolvedValue(intent());
      await expect(service.lastExpired('buyerUser')).resolves.toEqual(expect.objectContaining({ canReport: true, reason: null }));
    });

    it('sin QR vencidos', async () => {
      prisma.paymentIntent.findFirst.mockResolvedValue(null);
      await expect(service.lastExpired('buyerUser')).resolves.toEqual(expect.objectContaining({ intent: null, canReport: false }));
    });
  });

  describe('verifyManually (el admin comprobó el pago en la pasarela)', () => {
    it('QR vencido dentro del plazo: recupera la compra y cierra los reportes', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      settlement.reviveExpired.mockResolvedValue({ ok: true, orders: 2 });

      const res = await service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 265 });

      expect(settlement.reviveExpired).toHaveBeenCalledWith('pi1', expect.objectContaining({ source: 'MANUAL', verifiedBy: 'admin1', reference: 'BNB-9' }));
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ eventType: 'LATE_PAYMENT_RECOVERED', idempotencyKey: 'late-payment-pi1-BNB-9' }),
      });
      expect(prisma.supportTicket.updateMany).toHaveBeenCalledWith({
        where: { entityType: 'PAYMENT', relatedEntityId: 'pi1', status: { in: ['OPEN', 'IN_PROGRESS'] } },
        data: expect.objectContaining({ status: 'RESOLVED', supportAgentId: 'admin1', resolutionAction: 'PAYMENT_RECOVERED', resolvedAt: expect.any(Date) }),
      });
      expect(res).toEqual(expect.objectContaining({ paymentIntentId: 'pi1', result: 'RECOVERED', message: expect.any(String) }));
      expect(res.intent).toBeDefined();
      expect((res.intent as any).qrCodeUrl).toBeUndefined();
    });

    it('QR vencido fuera del plazo de recuperación: devuelve el dinero', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ qrExpiresAt: new Date(Date.now() - 100 * HOUR) }));
      const res = await service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 265 });
      expect(settlement.reviveExpired).not.toHaveBeenCalled();
      expect(payments.createRefund).toHaveBeenCalledWith('pi1', 265, expect.any(String), 'refund-late-payment-pi1-BNB-9');
      expect(res.result).toBe('REFUNDED');
    });

    it('refundOnly: devuelve sin intentar recuperar', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      const res = await service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 265, refundOnly: true });
      expect(settlement.reviveExpired).not.toHaveBeenCalled();
      expect(res.result).toBe('REFUNDED');
    });

    it('un monto distinto (posible error de tipeo) no reembolsa salvo refundOnly', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      await expect(service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 26.5 })).rejects.toThrow('El monto no coincide');
      expect(payments.createRefund).not.toHaveBeenCalled();
    });

    it('si la pasarela falla al devolver queda REFUND_FAILED para gestión manual', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ status: 'CANCELLED' }));
      payments.createRefund.mockRejectedValue(new Error('gateway'));
      const res = await service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 265 });
      expect(res.result).toBe('REFUND_FAILED');
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'LATE_PAYMENT_REFUND_FAILED' }) });
    });

    it('QR aún vigente con webhook perdido: confirma el pago normal', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ status: 'AWAITING_PAYMENT', qrExpiresAt: new Date(Date.now() + HOUR) }));
      settlement.confirmPayment.mockResolvedValue('PAID');
      const res = await service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 265 });
      expect(settlement.confirmPayment).toHaveBeenCalledWith('pi1', expect.objectContaining({ logKey: 'manual-pi1-BNB-9' }));
      expect(res.result).toBe('CONFIRMED');
    });

    it('es idempotente: la misma referencia no se procesa dos veces', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent());
      prisma.paymentLog.findUnique.mockResolvedValue({ id: 'ya' });
      const res = await service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 265 });
      expect(res.result).toBe('ALREADY_PROCESSED');
      expect(settlement.reviveExpired).not.toHaveBeenCalled();
      expect(payments.createRefund).not.toHaveBeenCalled();
    });

    it('no toca un pago ya confirmado', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(intent({ status: 'PAID' }));
      await expect(service.verifyManually('admin1', 'pi1', { reference: 'BNB-9', amount: 265 })).rejects.toThrow(BadRequestException);
    });
  });

  describe('rejectReport', () => {
    it('cierra los reportes abiertos y avisa al usuario', async () => {
      prisma.supportTicket.findMany.mockResolvedValue([{ id: 't1', creatorId: 'buyerUser' }]);
      await service.rejectReport('admin1', 'pi1', 'No existe esa referencia');
      expect(prisma.supportTicket.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['t1'] } },
        data: expect.objectContaining({ status: 'CLOSED', supportAgentId: 'admin1', resolutionAction: 'PAYMENT_REJECTED', resolutionNote: 'No existe esa referencia' }),
      });
      expect(notifications.createNotification).toHaveBeenCalledWith('buyerUser', 'No encontramos tu pago', expect.stringContaining('No existe'), 'PAYMENT', '/support');
    });
  });
});
