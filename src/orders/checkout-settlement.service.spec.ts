import { CheckoutSettlementService } from './checkout-settlement.service';

describe('Liquidación de una compra coordinada', () => {
  const order = {
    id: 'order', buyerId: 'buyer', productId: 'product', quantity: 1, fulfillmentMode: 'COORDINATED',
    product: { sellerId: 'seller', title: 'Polera', seller: { userId: 'seller-user',storeName:'Moda' } },
  };

  it.each([0, 1, 2])('abre el chat sin sustituir otro pedido activo (vínculos actualizados: %i)', async (count) => {
    const tx = {
      paymentIntent: {
        updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
        findUnique: jest.fn().mockResolvedValue({ buyer: { userId: 'buyer-user' }, orders: [order], shipments: [], totalAmount: '102' }),
      },
      orderTicket: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn() },
      product: { update: jest.fn() },
      paymentLog: { create: jest.fn() },
      chatSession: { findUnique: jest.fn().mockResolvedValue(count === 2 ? { id: 'linked' } : null), update: jest.fn(), createMany: jest.fn(), findFirst: jest.fn().mockResolvedValue({ id: 'chat' }), updateMany: jest.fn().mockResolvedValue({ count }), create: jest.fn().mockResolvedValue({ id: 'dedicated' }) },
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
    if (count === 2) {
      expect(tx.chatSession.findFirst).not.toHaveBeenCalled();
      expect(tx.chatSession.create).not.toHaveBeenCalled();
      expect(tx.chatSession.update).toHaveBeenCalledWith({ where: { id: 'linked' }, data: { buyerArchivedAt: null, sellerArchivedAt: null, messageCount: { increment: 1 } } });
      expect(tx.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({ chatSessionId: 'linked' }) });
      return;
    }
    expect(tx.chatSession.findFirst).toHaveBeenCalledWith({ where: { buyerId: 'buyer', sellerId: 'seller', productId: 'product', stage: { in: ['CONSULTA_NUEVA', 'POR_CONCRETAR'] } } });
    expect(tx.chatSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'chat', OR: [{ orderId: null }, { orderId: 'order' }] }),
      data: { orderId: 'order', stage: 'POR_CONCRETAR', buyerArchivedAt: null, sellerArchivedAt: null, messageCount: { increment: 1 } },
    }));
    expect(tx.message.create).toHaveBeenCalledTimes(1);
    expect(tx.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      chatSessionId: count ? 'chat' : 'dedicated', kind: 'SYSTEM', content: expect.stringContaining('Pago recibido.'), meta: { orderId: 'order' },
    }) });
    for (const userId of ['buyer-user', 'seller-user']) {
      expect(notifications.createNotification).toHaveBeenCalledWith(userId, userId==='buyer-user'?'Compra realizada':'Pago recibido', userId==='buyer-user'?expect.stringContaining('Polera en Moda'):expect.any(String), 'ORDER', count ? '/chat/chat' : '/chat/dedicated');
    }
  });
  it('liquida la tarjeta en su chat con un único mensaje de pago', async () => {
    const tx = {
      paymentIntent: {
        updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
        findUnique: jest.fn().mockResolvedValue({ orders: [{ ...order, sourceSaleOfferId: 'offer' }], shipments: [], totalAmount: '102' }),
      },
      orderTicket: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn() },
      product: { update: jest.fn() },
      productVariant: { update: jest.fn() },
      paymentLog: { create: jest.fn() },
      chatSession: { update: jest.fn().mockResolvedValue({ id: 'chat-original' }), createMany: jest.fn(), create: jest.fn() },
      saleOffer: { update: jest.fn().mockResolvedValue({ variantId: 'variant', quantity: 1 }) },
      message: { create: jest.fn() },
    };
    const service = new CheckoutSettlementService(
      { $transaction: (fn: (mock: typeof tx) => unknown) => fn(tx) } as never,
      { createNotification: jest.fn() } as never, {} as never, { invalidate: jest.fn() } as never,
    );
    const payment = { amount: '102', logKey: 'webhook-1', reference: 'ref-1', source: 'WEBHOOK' as const };
    await expect(service.confirmPayment('qr', payment)).resolves.toBe('PAID');
    await expect(service.confirmPayment('qr', payment)).resolves.toBe('NOT_AWAITING');
    expect(tx.saleOffer.update).toHaveBeenCalledWith({ where: { orderId: 'order', status: 'PAYING' }, data: { status: 'PAID' } });
    expect(tx.chatSession.update).toHaveBeenCalledWith({
      where: { orderId: 'order' }, data: { stage: 'VENTA_CONCLUIDA', buyerArchivedAt: null, sellerArchivedAt: null, messageCount: { increment: 1 } },
    });
    expect(tx.chatSession.createMany).not.toHaveBeenCalled();
    expect(tx.chatSession.create).not.toHaveBeenCalled();
    expect(tx.productVariant.update).toHaveBeenCalledWith({ where: { id: 'variant' }, data: { stockReserved: { decrement: 1 } } });
    expect(tx.message.create).toHaveBeenCalledTimes(1);
    expect(tx.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({ chatSessionId: 'chat-original', meta: { orderId: 'order' } }) });
  });
});
