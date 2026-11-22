import { CheckoutSettlementService } from './checkout-settlement.service';

describe('Liquidación de una compra coordinada', () => {
  const order = {
    id: 'order', buyerId: 'buyer', productId: 'product', quantity: 1, fulfillmentMode: 'COORDINATED',
    product: { sellerId: 'seller', title: 'Polera', seller: { userId: 'seller-user' } },
  };

  it.each([0, 1])('abre el chat sin sustituir otro pedido activo (vínculos actualizados: %i)', async (count) => {
    const tx = {
      paymentIntent: {
        updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
        findUnique: jest.fn().mockResolvedValue({ buyer: { userId: 'buyer-user' }, orders: [order], shipments: [], totalAmount: '102' }),
      },
      orderTicket: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn() },
      product: { update: jest.fn() },
      paymentLog: { create: jest.fn() },
      chatSession: { upsert: jest.fn().mockResolvedValue({ id: 'chat' }), updateMany: jest.fn().mockResolvedValue({ count }) },
      message: { create: jest.fn() },
    };
    const notifications = { createNotification: jest.fn() };
    const service = new CheckoutSettlementService(
      { $transaction: (fn: (mock: typeof tx) => unknown) => fn(tx) } as never,
      notifications as never,
      {} as never,
      { invalidate: jest.fn() } as never,
    );
    const payment = { amount: '102', logKey: 'webhook-1', reference: 'ref-1', source: 'WEBHOOK' as const };
    await expect(service.confirmPayment('qr', payment)).resolves.toBe('PAID');
    await expect(service.confirmPayment('qr', payment)).resolves.toBe('NOT_AWAITING');
    expect(tx.orderTicket.update).toHaveBeenCalledWith({ where: { id: 'order' }, data: { deliveryStatus: 'AWAITING_HANDOFF', confirmationDeadline: null } });
    expect(tx.orderTicket.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { paymentStatus: 'HELD_IN_ESCROW' } }));
    expect(tx.chatSession.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ stage: 'POR_CONCRETAR' }) }));
    expect(tx.chatSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'chat', OR: expect.arrayContaining([{ orderId: null }, { order: { paymentStatus: { in: ['REFUNDED', 'RELEASED_TO_SELLER'] } } }]) },
      data: { orderId: 'order' },
    }));
    expect(tx.message.create).toHaveBeenCalledTimes(1);
    expect(tx.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      chatSessionId: 'chat', kind: 'SYSTEM', content: expect.stringContaining('Pago recibido.'), meta: { orderId: 'order' },
    }) });
    for (const userId of ['buyer-user', 'seller-user']) {
      expect(notifications.createNotification).toHaveBeenCalledWith(userId, 'Pago recibido', expect.any(String), 'ORDER', '/chat/chat');
    }
  });
});
