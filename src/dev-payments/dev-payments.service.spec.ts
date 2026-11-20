import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DevPaymentsService } from './dev-payments.service';

describe('DevPaymentsService (pasarela simulada)', () => {
  const intent = {
    id: 'intent-1',
    purpose: 'CHECKOUT',
    status: 'AWAITING_PAYMENT',
    totalAmount: { toString: () => '266.00', valueOf: () => 266 } as any,
    buyer: { userId: 'buyer-user' },
    seller: null,
    subscription: null,
  };
  let prisma: any;
  let payments: any;
  let orders: any;
  let service: DevPaymentsService;

  beforeEach(() => {
    prisma = {
      paymentIntent: { findUnique: jest.fn().mockResolvedValueOnce(intent).mockResolvedValueOnce({ ...intent, status: 'PAID', orders: [] }) },
      orderTicket: { findUnique: jest.fn() },
    };
    payments = { fakeMode: true, registerFakeWebhookSink: jest.fn() };
    orders = { handleWebhook: jest.fn().mockResolvedValue(undefined) };
    service = new DevPaymentsService(prisma, payments, orders);
  });

  it('registra el webhook simulado solo en modo fake', () => {
    service.onModuleInit();
    expect(payments.registerFakeWebhookSink).toHaveBeenCalledTimes(1);
    payments.fakeMode = false;
    payments.registerFakeWebhookSink.mockClear();
    service.onModuleInit();
    expect(payments.registerFakeWebhookSink).not.toHaveBeenCalled();
  });

  it('confirma con el MISMO contrato del webhook real y el monto exacto del intent', async () => {
    const res = await service.confirmPayment('intent-1', { userId: 'buyer-user', roles: ['BUYER'] as any });
    expect(orders.handleWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'QR_PAYMENT_COMPLETED', transactionId: 'intent-1', status: 'EXITO', amount: 266 }),
    );
    expect(res).toMatchObject({ simulated: true, previousStatus: 'AWAITING_PAYMENT', paymentIntent: { status: 'PAID' } });
  });

  it('otro comprador no puede confirmar un pago ajeno', async () => {
    await expect(service.confirmPayment('intent-1', { userId: 'otro', roles: ['BUYER'] as any })).rejects.toThrow(ForbiddenException);
    expect(orders.handleWebhook).not.toHaveBeenCalled();
  });

  it('ADMIN y SUPPORT pueden confirmar cualquier pago', async () => {
    await service.confirmPayment('intent-1', { userId: 'admin', roles: ['ADMIN'] as any });
    expect(orders.handleWebhook).toHaveBeenCalled();
  });

  it('la tienda confirma el pago de su destacado', async () => {
    prisma.paymentIntent.findUnique = jest
      .fn()
      .mockResolvedValueOnce({ ...intent, purpose: 'FEATURED', buyer: null, seller: { userId: 'seller-user' } })
      .mockResolvedValueOnce({ ...intent, status: 'PAID', orders: [] });
    await service.confirmPayment('intent-1', { userId: 'seller-user', roles: ['SELLER'] as any });
    expect(orders.handleWebhook).toHaveBeenCalled();
  });

  it('con la pasarela real responde 404 y no toca nada', async () => {
    payments.fakeMode = false;
    await expect(service.confirmPayment('intent-1', { userId: 'admin', roles: ['ADMIN'] as any })).rejects.toThrow(NotFoundException);
    await expect(service.settlePayout('payout-x', 'accept')).rejects.toThrow(NotFoundException);
    expect(prisma.paymentIntent.findUnique).not.toHaveBeenCalled();
    expect(orders.handleWebhook).not.toHaveBeenCalled();
  });

  it('settlePayout rechaza claves inválidas y dispara PAYOUT_REJECTED', async () => {
    await expect(service.settlePayout('nada', 'reject')).rejects.toThrow(NotFoundException);
    const orderId = '6415a9cf-ed78-4643-9f82-8268b76334c7';
    prisma.orderTicket.findUnique.mockResolvedValueOnce({ id: orderId, totalAmount: 100 }).mockResolvedValueOnce({ id: orderId, paymentStatus: 'HELD_IN_ESCROW' });
    await service.settlePayout(`payout-${orderId}-r2`, 'reject');
    expect(orders.handleWebhook).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'PAYOUT_REJECTED', transactionId: `payout-${orderId}-r2` }));
  });
});
