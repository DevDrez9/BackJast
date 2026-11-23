import { Prisma } from '@prisma/client';
import { OrdersService } from './orders.service';
import { SupportService } from '../support/support.service';

function setup() {
  const order: any = {
    id: 'order', deletedAt: null, buyerId: 'buyer-profile', productId: 'product', paymentIntentId: 'intent',
    fulfillmentMode: 'COORDINATED', deliveryStatus: 'AWAITING_HANDOFF', paymentStatus: 'HELD_IN_ESCROW',
    sellerDeliveredAt: null, buyerConfirmedAt: null, sellerNotDeliveredAt: null, reviewRequestedAt: null,
    totalAmount: new Prisma.Decimal(100), serviceFeeAmount: new Prisma.Decimal(2), quantity: 2,
    buyer: { userId: 'buyer', user: { id: 'buyer', displayName: 'Comprador' } },
    product: { id: 'product', sellerId: 'seller-profile', title: 'Polera', imageUrls: [], seller: { id: 'seller-profile', userId: 'seller', storeName: 'Tienda' } },
  };
  const matches = (where: Record<string, any>) => Object.entries(where).every(([field, value]) => {
    if (value !== null && typeof value === 'object') {
      if ('not' in value) return order[field] !== value.not;
      if ('lt' in value) return order[field] && order[field] < value.lt;
    }
    return order[field] === value;
  });
  const tx = {
    orderTicket: {
      findUnique: jest.fn(async () => ({ ...order })),
      findUniqueOrThrow: jest.fn(async () => ({ ...order })),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn(async ({ where, data }) => {
        if (!matches(where)) return { count: 0 };
        Object.assign(order, data);
        return { count: 1 };
      }),
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn(async () => [{ ...order }]),
    },
    chatSession: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue({ orderId: 'order' }),
      findMany: jest.fn().mockResolvedValue([{ id: 'chat', buyerId: 'buyer-profile', sellerId: 'seller-profile', productId: 'product' }]),
    },
    sellerProfile: { findUnique: jest.fn(async ({ where }) => where.userId === 'seller' ? { id: 'seller-profile' } : null) },
    storeStaff: { findUnique: jest.fn().mockResolvedValue(null) },
    product: { update: jest.fn() },
    paymentLog: { create: jest.fn() },
    supportTicket: { findFirst: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'ticket' }), updateMany: jest.fn() },
  };
  const prisma = { ...tx, $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)) };
  const notifications = { createNotification: jest.fn() };
  const paymentIntents = { refund: jest.fn() };
  const escrow = { releaseNow: jest.fn(async () => { order.paymentStatus = 'PROCESSING_PAYOUT'; }) };
  const productCache = { invalidate: jest.fn() };
  const support = new SupportService(prisma as never, {} as never, paymentIntents as never, {} as never, notifications as never, escrow as never, productCache as never);
  const service = new OrdersService(
    prisma as never, {} as never, paymentIntents as never, notifications as never, {} as never,
    support, {} as never, {} as never, {} as never, {} as never, {} as never,
    undefined, undefined, undefined, undefined, undefined, escrow as never, productCache as never,
  );
  return { service, tx, order, escrow, notifications, paymentIntents, productCache };
}

describe('Estados de entrega coordinada', () => {
  it.each(['buyer', 'seller'])('confirma en cualquier orden, con %s primero, y libera una sola vez', async (first) => {
    const { service, tx, escrow, notifications } = setup();
    const buyer = () => service.confirmReceipt('order', 'buyer');
    const seller = () => service.markDelivered('order', 'seller');
    const [start, finish] = first === 'buyer' ? [buyer, seller] : [seller, buyer];
    await expect(start()).resolves.toMatchObject({ deliveryStatus: 'AWAITING_HANDOFF', paymentStatus: 'HELD_IN_ESCROW' });
    await start();
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createNotification).toHaveBeenCalledWith(
      first === 'buyer' ? 'seller' : 'buyer',
      expect.any(String),
      expect.stringContaining(first === 'buyer' ? 'El comprador confirmó' : 'La tienda marcó tu pedido como entregado'),
      'ORDER',
      '/orders/order',
    );
    expect(escrow.releaseNow).not.toHaveBeenCalled();
    await expect(finish()).resolves.toMatchObject({ deliveryStatus: 'DELIVERED', sellerDeliveredAt: expect.any(Date), buyerConfirmedAt: expect.any(Date) });
    await expect(finish()).resolves.toMatchObject({ deliveryStatus: 'DELIVERED' });
    expect(escrow.releaseNow).toHaveBeenCalledTimes(1);
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect(tx.chatSession.updateMany).toHaveBeenCalledWith({ where: { orderId: 'order' }, data: { stage: 'VENTA_CONCLUIDA' } });
  });

  it('acepta ambas confirmaciones concurrentes con un solo cambio a DELIVERED', async () => {
    const { service, tx, order } = setup();
    await Promise.all([service.markDelivered('order', 'seller'), service.confirmReceipt('order', 'buyer')]);
    expect(order).toMatchObject({ deliveryStatus: 'DELIVERED', sellerDeliveredAt: expect.any(Date), buyerConfirmedAt: expect.any(Date) });
    expect(tx.chatSession.updateMany.mock.calls.filter(([args]) => args.data.stage === 'VENTA_CONCLUIDA')).toHaveLength(1);
  });

  it('abre una disputa con el motivo del comprador y cierra el chat', async () => {
    const { service, tx, escrow } = setup();
    await expect(service.rejectReceipt('order', 'buyer', 'No llegó el pedido')).resolves.toEqual({
      orderId: 'order', status: 'DISPUTED', ticketId: 'ticket',
    });
    expect(tx.supportTicket.create).toHaveBeenCalledWith({ data: expect.objectContaining({ entityType: 'ORDER', reason: 'No llegó el pedido' }) });
    expect(tx.chatSession.updateMany).toHaveBeenCalledWith({ where: { orderId: 'order' }, data: { stage: 'CERRADO_DISPUTA' } });
    expect(escrow.releaseNow).not.toHaveBeenCalled();
  });

  it('devuelve los productos sin la tarifa y repone stock una vez', async () => {
    const { service, tx, order, paymentIntents, notifications } = setup();
    const expected = { orderId: 'order', paymentStatus: 'REFUNDED', refundedAmount: new Prisma.Decimal(100) };
    await expect(service.markNotDelivered('order', 'seller', 'No se acordó el envío')).resolves.toEqual(expected);
    await expect(service.markNotDelivered('order', 'seller')).resolves.toEqual(expected);
    expect(paymentIntents.refund).toHaveBeenCalledTimes(1);
    expect(paymentIntents.refund).toHaveBeenCalledWith('intent', order.totalAmount, expect.any(String), 'not-delivered-order', tx);
    expect(tx.product.update).toHaveBeenCalledWith({ where: { id: 'product' }, data: { stockAvailable: { increment: 2 } } });
    expect(order).toMatchObject({ sellerNotDeliveredAt: expect.any(Date), sellerNotDeliveredReason: 'No se acordó el envío' });
    expect(tx.chatSession.updateMany).toHaveBeenCalledWith({ where: { orderId: 'order' }, data: { stage: 'VENTA_CONCLUIDA' } });
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
  });

  it('impide que la tienda reembolse si el comprador ya confirmó', async () => {
    const { service, paymentIntents } = setup();
    await service.confirmReceipt('order', 'buyer');
    await expect(service.markNotDelivered('order', 'seller')).rejects.toThrow('no se puede');
    expect(paymentIntents.refund).not.toHaveBeenCalled();
  });

  it('indica la fecha de revisión y crea un ticket luego de siete días', async () => {
    const { service, tx, order, notifications } = setup();
    order.sellerDeliveredAt = new Date(Date.now() - 6 * 86_400_000);
    const error = await service.requestReview('order', 'seller').catch((caught) => caught);
    expect(error.getResponse()).toMatchObject({ statusCode: 400, availableAt: new Date(order.sellerDeliveredAt.getTime() + 7 * 86_400_000).toISOString() });
    expect(tx.supportTicket.create).not.toHaveBeenCalled();
    order.sellerDeliveredAt = new Date(Date.now() - 8 * 86_400_000);
    await expect(service.requestReview('order', 'seller')).resolves.toMatchObject({ ticketId: 'ticket', reviewRequestedAt: expect.any(Date) });
    expect(tx.supportTicket.create).toHaveBeenCalledTimes(1);
    expect(notifications.createNotification).toHaveBeenCalledWith('buyer', expect.any(String), expect.any(String), 'ORDER', '/orders/order');
    await expect(service.requestReview('order', 'seller')).rejects.toThrow('ya se solicitó');
  });

  it('pagina pendientes e identifica la confirmación, contraparte y chat', async () => {
    const { service, tx, order } = setup();
    order.sellerDeliveredAt = new Date(Date.now() - 8 * 86_400_000);
    const seller = await service.getPendingHandoff('seller', { role: 'seller', page: 2, limit: 1 });
    expect(seller).toMatchObject({ page: 2, limit: 1, total: 1, data: [{ missing: 'BUYER', canRequestReview: true, chatId: 'chat', counterpart: { id: 'buyer' } }] });
    expect(tx.orderTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({
      skip: 1, take: 1, where: expect.objectContaining({ product: { sellerId: 'seller-profile' } }),
    }));
    const buyer = await service.getPendingHandoff('buyer', { role: 'buyer' });
    expect(buyer.data[0]).toMatchObject({ canRequestReview: false, counterpart: { id: 'seller-profile' }, product: { id: 'product' } });
  });
});
