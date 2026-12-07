import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ChatService } from './chat.service';
import { SaleOffersService } from './sale-offers.service';

describe('SaleOffersService', () => {
  const session = {
    id: 'chat', buyerId: 'buyer', sellerId: 'store', productId: 'product',
    buyer: { userId: 'buyer-user' }, seller: { userId: 'owner' },
  };
  const product = { id: 'product', title: 'Zapatillas', imageUrls: ['foto'], stockAvailable: 3, stockReserved: 0, price: new Prisma.Decimal(300) };
  const variant = { id: 'variant', size: '42', color: 'Negro', stockAvailable: 2, price: new Prisma.Decimal(250) };
  const order = { id: 'order', fulfillmentMode: 'COORDINATED' };
  const makeOffer = () => ({
    id: 'offer', chatSessionId: 'chat', productId: 'product', product,
    variantId: 'variant', variant, size: null, quantity: 2, unitPrice: new Prisma.Decimal(250),
    serviceFeeAmount: new Prisma.Decimal(2), totalAmount: new Prisma.Decimal(502),
    status: 'PENDING', expiresAt: new Date(Date.now() + 3600000), createdAt: new Date(), orderId: null,
    chatSession: session, order: null,
  });

  let service: SaleOffersService;
  let prisma: {
    chatSession: { findUnique: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
    userBlock: { findFirst: jest.Mock };
    storeStaff: { findUnique: jest.Mock };
    product: { findFirst: jest.Mock };
    saleOffer: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; findMany: jest.Mock; updateMany: jest.Mock; create: jest.Mock };
    message: { create: jest.Mock };
  };
  let realtime: { emitToRoom: jest.Mock; emitToUser: jest.Mock; emitToStore: jest.Mock };
  let checkout: { checkoutSaleOffer: jest.Mock };
  let intents: { releaseUnpaid: jest.Mock };

  beforeEach(() => {
    prisma = {
      userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'store' }) },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      chatSession: { findUnique: jest.fn().mockResolvedValue(session), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn() },
      storeStaff: { findUnique: jest.fn().mockResolvedValue(null) },
      product: { findFirst: jest.fn().mockResolvedValue({ ...product, variants: [variant] }) },
      saleOffer: {
        findUnique: jest.fn().mockImplementation(makeOffer), findUniqueOrThrow: jest.fn().mockResolvedValue({ ...makeOffer(), status: 'CANCELLED' }),
        findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(({ data }) => ({ ...makeOffer(), variant: data.variantId ? variant : null, ...data })),
      },
      message: { create: jest.fn(({ data }) => ({ id: 'message', ...data })) },
    };
    const db = { ...prisma, $transaction: (callback: (tx: typeof prisma) => unknown) => callback(prisma) };
    realtime = { emitToRoom: jest.fn(), emitToUser: jest.fn(), emitToStore: jest.fn() };
    checkout = { checkoutSaleOffer: jest.fn() };
    intents = { releaseUnpaid: jest.fn() };
    service = new SaleOffersService(db as never, new ChatService(db as never), checkout as never, intents as never, realtime as never);
  });

  it.each(['owner', 'staff'])('permite que %s cree la tarjeta y la emite con meta', async (userId) => {
    prisma.storeStaff.findUnique.mockResolvedValue({ sellerId: 'store', isActive: true });
    const offer = await service.create('chat', userId, { quantity: 2, variantId: 'variant' });
    expect(offer).toMatchObject({ unitPrice: '250.00', subtotal: '500.00', totalAmount: '502.00', status: 'PENDING' });
    expect(offer.expiresAt.getTime() - Date.now()).toBeGreaterThan(24 * 3600000 - 500);
    expect(prisma.chatSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ stage: 'POR_CONCRETAR' }) }));
    expect(prisma.saleOffer.updateMany).toHaveBeenCalledWith({
      where: { chatSessionId: 'chat', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(realtime.emitToRoom).toHaveBeenCalledWith('chat', 'newMessage', expect.objectContaining({
      kind: 'SALE_OFFER', meta: { offerId: 'offer' }, offer,
    }));
  });

  it.each(['buyer-user', 'otro'])('impide que %s cree o cancele una tarjeta', async (userId) => {
    await expect(service.create('chat', userId, { quantity: 1 })).rejects.toThrow(ForbiddenException);
    await expect(service.cancel('offer', userId)).rejects.toThrow(ForbiddenException);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it.each([[3, 'variant', 'Stock insuficiente'], [1, 'ajena', 'Elige una variante']])(
    'rechaza cantidad %s y variante %s con %s', async (quantity, variantId, message) => {
      await expect(service.create('chat', 'owner', { quantity, variantId })).rejects.toThrow(message);
      expect(prisma.saleOffer.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    { measurements: { sizes: { 30: {}, 32: {} } }, size: '32', expected: '32' },
    { measurements: null, size: undefined, expected: null },
  ])('guarda y muestra la talla $expected en la tarjeta y el mensaje', async ({ measurements, size, expected }) => {
    prisma.product.findFirst.mockResolvedValue({ ...product, measurements, variants: [] });
    const offer = await service.create('chat', 'owner', { quantity: 1, size });

    expect(prisma.saleOffer.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ size: expected }),
    }));
    expect(offer).toMatchObject({ size: expected });
    expect(realtime.emitToRoom).toHaveBeenCalledWith('chat', 'newMessage', expect.objectContaining({
      offer: expect.objectContaining({ size: expected }),
    }));
  });

  it.each([
    { measurements: { sizes: { 30: {} } }, size: undefined, error: 'Elige una talla' },
    { measurements: { sizes: { 30: {} } }, size: '31', error: 'La talla 31 no existe para este producto' },
    { measurements: null, size: '30', error: 'no se vende por talla' },
  ])('rechaza una talla si corresponde el error "$error"', async ({ measurements, size, error }) => {
    prisma.product.findFirst.mockResolvedValue({ ...product, measurements, variants: [] });
    await expect(service.create('chat', 'owner', { quantity: 1, size })).rejects.toThrow(error);
    expect(prisma.saleOffer.create).not.toHaveBeenCalled();
  });

  it('rechaza la cantidad si supera el stock descontando las reservas', async () => {
    prisma.product.findFirst.mockResolvedValue({ ...product, stockReserved: 2, variants: [] });
    await expect(service.create('chat', 'owner', { quantity: 2 })).rejects.toThrow('Stock insuficiente');
    expect(prisma.saleOffer.create).not.toHaveBeenCalled();
  });

  it('cancela una tarjeta pendiente y emite el aviso', async () => {
    await expect(service.cancel('offer', 'owner')).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(realtime.emitToRoom).toHaveBeenCalledWith('chat', 'newMessage', expect.objectContaining({
      kind: 'SYSTEM', content: 'La tienda canceló la tarjeta de venta',
    }));
  });

  it('solo deja pagar al comprador y rechaza una tarjeta vencida', async () => {
    await expect(service.pay('offer', 'owner')).rejects.toThrow(ForbiddenException);
    prisma.saleOffer.findUnique.mockResolvedValue({ ...makeOffer(), expiresAt: new Date(0) });
    await expect(service.pay('offer', 'buyer-user')).rejects.toThrow(BadRequestException);
    expect(checkout.checkoutSaleOffer).not.toHaveBeenCalled();
  });

  it('delega el pago y reutiliza el QR vigente en una segunda solicitud', async () => {
    const paymentIntent = { status: 'AWAITING_PAYMENT', id: 'qr', qrExpiresAt: new Date(Date.now() + 300000) };
    checkout.checkoutSaleOffer.mockResolvedValue({ orders: [order], paymentIntent });
    await expect(service.pay('offer', 'buyer-user')).resolves.toEqual({ order, paymentIntent });
    expect(checkout.checkoutSaleOffer).toHaveBeenCalledWith('buyer-user', expect.objectContaining({ unitPrice: new Prisma.Decimal(250) }), '42');
    prisma.saleOffer.findUnique.mockResolvedValue({ ...makeOffer(), status: 'PAYING', order: { ...order, paymentIntent } });
    await expect(service.pay('offer', 'buyer-user')).resolves.toEqual({ order, paymentIntent });
    expect(checkout.checkoutSaleOffer).toHaveBeenCalledTimes(1);
  });

  it('env?a al checkout la talla guardada de una tarjeta sin variante', async () => {
    const offer = { ...makeOffer(), variantId: null, variant: null, size: '32' };
    prisma.saleOffer.findUnique.mockResolvedValue(offer);
    checkout.checkoutSaleOffer.mockResolvedValue({ orders: [{ ...order, size: '32' }], paymentIntent: { id: 'qr' } });

    await expect(service.pay('offer', 'buyer-user')).resolves.toMatchObject({ order: { size: '32' } });
    expect(checkout.checkoutSaleOffer).toHaveBeenCalledWith('buyer-user', offer, '32');
  });

  it('vence tarjetas pendientes una sola vez y avisa al chat', async () => {
    prisma.saleOffer.findMany.mockResolvedValue([{ ...makeOffer(), chatSession: session }]);
    prisma.saleOffer.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await service.expirePending();
    await service.expirePending();
    expect(prisma.saleOffer.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: 'PENDING', expiresAt: { lte: expect.any(Date) } },
    }));
    expect(prisma.message.create).toHaveBeenCalledTimes(1);
    expect(realtime.emitToRoom).toHaveBeenCalledWith('chat', 'newMessage', expect.objectContaining({
      kind: 'SYSTEM', content: 'La tarjeta de venta venció',
    }));
  });
});
