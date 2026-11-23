import { LiveStockEventsService } from '../lives/live-stock-events.service';
import { ProductCacheService } from '../products/product-cache.service';
import type { Cache } from 'cache-manager';
import { Test, TestingModule } from '@nestjs/testing';
import { PaymentProviderException } from '../payments/payment-provider.exception';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CheckoutService, MSG_PRIORITY_SINGLE_STORE } from './checkout.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { OffersService } from '../offers/offers.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { DeliveryPricingService } from '../delivery/delivery-pricing.service';
import { zoneKey } from '../delivery/zones';

/**
 * Checkout con un solo QR: agrupa por ciudad de la tienda (un envío por
 * ciudad de origen), suma envíos (fijo local / + recargo interciudad),
 * reserva stock de forma atómica y revierte todo si algo falla.
 */
describe('CheckoutService', () => {
  const originalDelivery = process.env.DELIVERY_ENABLED;
  beforeAll(() => { process.env.DELIVERY_ENABLED = "true"; });
  afterAll(() => {
    if (originalDelivery === undefined) delete process.env.DELIVERY_ENABLED;
    else process.env.DELIVERY_ENABLED = originalDelivery;
  });
  let service: CheckoutService;
  const liveRequest = jest.fn();
  let prisma: any;
  let intents: any;
  let offers: any;
  let pricing: any;

  // Sin dirección escrita: zona del admin + pin + referencia (+ horario de recepción opcional)
  const zone = { id: 'z-sop', name: 'Sopocachi', code: 'SOP', color: '#1E88E5', city: 'La Paz', department: 'LA_PAZ', isActive: true };
  const address = {
    id: 'addr1', buyerId: 'b1', department: 'LA_PAZ', city: 'La Paz', zoneId: zone.id, zone, reference: null,
    lat: new Prisma.Decimal('-16.5103'), lng: new Prisma.Decimal('-68.1267'), phone: '70000000', receptionFrom: null, receptionTo: null, deletedAt: null,
  };

  // Tiendas registradas en el test: el plan (límite y comisión) se resuelve por
  // sellerProfile.findUnique (plans/commission.util). `subscription` en extra
  // define el límite y la comisión de su opción NONE.
  const sellers = new Map<string, any>();
  const seller = (id: string, city: string, department = 'LA_PAZ', extra: any = {}) => {
    const s = { id, userId: `${id}-user`, storeName: `Tienda ${id}`, department, city, pickupZoneId: 'z-cen', pickupLat: new Prisma.Decimal('-16.4957'), pickupLng: new Prisma.Decimal('-68.1336'), deletedAt: null, ...extra };
    sellers.set(id, s);
    return s;
  };
  const planOf = (s: any) => ({
    id: `plan-${s.id}`,
    code: 'PARTICULAR',
    name: 'Particular',
    salesLimitPerPeriod: s.subscription && 'salesLimitPerPeriod' in s.subscription ? s.subscription.salesLimitPerPeriod : 100,
    activeProductsLimit: null,
    options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: s.subscription?.commissionPercentage ?? new Prisma.Decimal(5) }],
  });
  const product = (id: string, price: string, s: any, extra: any = {}) => ({
    id, title: `Producto ${id}`, price: new Prisma.Decimal(price), status: 'ACTIVE', deletedAt: null, stockAvailable: 10,
    sellerId: s.id, seller: s, ...extra,
  });

  const quote = (total: number, isIntercity = false, intercity = 0) => ({
    isIntercity,
    deliveryFee: new Prisma.Decimal(total - intercity),
    intercityFee: new Prisma.Decimal(intercity),
    estimatedDays: isIntercity ? 2 : 0,
    total: new Prisma.Decimal(total),
  });

  const deleteDetail = jest.fn();

  beforeEach(async () => {
    deleteDetail.mockReset().mockResolvedValue(true);
    sellers.clear();
    prisma = {
      appSetting: { findUnique: jest.fn().mockImplementation(async ({ where }) => where.key === 'orders.marketplaceDirectBuy' ? { value: true } : null) },
      buyerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'b1', deletedAt: null }) },
      buyerAddress: { findUnique: jest.fn().mockResolvedValue(address) },
      product: { findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      orderTicket: { count: jest.fn().mockResolvedValue(0) },
      sellerProfile: { findUnique: jest.fn().mockImplementation(async ({ where }: any) => (sellers.has(where.id) ? { id: where.id, plan: planOf(sellers.get(where.id)) } : null)) },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      // Un depósito por zona (lunes a domingo, recojo 08:00–13:00, reparto 14:00–19:00)
      warehouse: {
        findMany: jest.fn().mockResolvedValue([
          { zone: zoneKey('LA_PAZ', 'La Paz'), city: 'La Paz' },
          { zone: zoneKey('COCHABAMBA', 'Cochabamba'), city: 'Cochabamba' },
          { zone: zoneKey('SANTA_CRUZ', 'Santa Cruz'), city: 'Santa Cruz' },
        ]),
        findFirst: jest.fn().mockImplementation(async ({ where }: any) => ({
          id: `wh-${where.zone}`,
          lat: new Prisma.Decimal('-16.5096'),
          lng: new Prisma.Decimal('-68.1254'),
          routeWindowStart: '08:00',
          routeCutoff: '13:00',
          deliveryWindowStart: '14:00',
          deliveryWindowEnd: '19:00',
          workDays: [1, 2, 3, 4, 5, 6, 7],
        })),
      },
      offer: { findUnique: jest.fn() },
      // Sin turnos cargados: las fechas salen del horario del depósito
      deliveryShift: { findMany: jest.fn().mockResolvedValue([]) },
      paymentIntent: {
        create: jest.fn().mockImplementation(({ data }: any) =>
          Promise.resolve({
            ...data,
            status: 'AWAITING_PAYMENT',
            shipments: data.shipments?.create ?? [],
            orders: data.orders.create,
          }),
        ),
      },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));

    intents = { scheduleRelease: jest.fn(), generateQr: jest.fn().mockResolvedValue({ qrCodeUrl: 'data:qr', qrExpiresAt: new Date(), raw: { qrImageBase64: 'data:qr' } }) };
    offers = { getActiveOfferForProduct: jest.fn().mockResolvedValue(null), computeEffectivePrice: jest.fn(), applyOfferSale: jest.fn() };
    pricing = { quote: jest.fn().mockResolvedValue(quote(15)) };

    liveRequest.mockReset();
    const stockEvents = new LiveStockEventsService({
      live: { findUnique: async () => ({ status: 'LIVE', roomId: 'room' }) },
      product: { findUnique: async () => ({ stockAvailable: 0, stockReserved: 1 }) },
    } as never, { configured: true, request: liveRequest } as never);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CheckoutService,
        { provide: LiveStockEventsService, useValue: stockEvents },
        { provide: ProductCacheService, useValue: new ProductCacheService({ del: deleteDetail } as unknown as Cache) },
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentIntentsService, useValue: intents },
        { provide: OffersService, useValue: offers },
        { provide: DeliveryPricingService, useValue: pricing },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: ChatService, useValue: { linkOrderToSession: jest.fn() } },
      ],
    }).compile();

    service = module.get(CheckoutService);
  });

  it('rechaza cotizar o comprar marketplace por defecto', async () => {
    prisma.appSetting.findUnique.mockResolvedValue(null);
    const items = [{ productId: 'p1', quantity: 1 }];
    for (const checkout of [service.checkout.bind(service), service.quote.bind(service)]) {
      await expect(checkout('user1', items)).rejects.toMatchObject({
        status: 400, response: {
          code: 'MARKETPLACE_CHAT_ONLY', message: 'Las compras del marketplace se coordinan por chat con la tienda',
        },
      });
    }
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it.each([
    { variantId: 'v1', size: '42' },
    { variantId: null, size: '32' },
  ])('compra una tarjeta coordinada de talla $size, reserva stock y vincula su chat', async ({ variantId, size }) => {
    prisma.appSetting.findUnique.mockResolvedValue(null);
    prisma.product.findMany.mockResolvedValue([product('p1', '400', seller('s1', 'La Paz'))]);
    prisma.productVariant = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
    prisma.chatSession = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
    prisma.saleOffer = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
    const qrExpiresAt = new Date(Date.now() + 5 * 60000);
    intents.generateQr.mockResolvedValue({ qrCodeUrl: 'qr', qrExpiresAt, raw: {} });
    const result = await service.checkoutSaleOffer('user1', {
      id: 'offer', chatSessionId: 'chat', productId: 'p1', variantId, size,
      quantity: 2, unitPrice: new Prisma.Decimal(250), serviceFeeAmount: new Prisma.Decimal(2),
    } as never, size);
    const [order] = result.orders;
    expect(order).toMatchObject({ fulfillmentMode: 'COORDINATED', commissionPercentage: 0, size, shipmentId: null });
    expect(order.totalAmount.toFixed(2)).toBe('500.00');
    expect(result.paymentIntent.totalAmount.toFixed(2)).toBe('502.00');
    expect(result.paymentIntent.qrExpiresAt).toBe(qrExpiresAt);
    expect(prisma.chatSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { orderId: order.id } }));
    expect(prisma.saleOffer.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'PAYING', orderId: order.id } }));
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', status: 'ACTIVE', stockAvailable: { gte: 2 }, deletedAt: null },
      data: { stockAvailable: { decrement: 2 }, stockReserved: { increment: 2 } },
    });
    expect(intents.scheduleRelease).toHaveBeenCalledWith(result.paymentIntent.id, qrExpiresAt);
    if (variantId) {
      expect(prisma.productVariant.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: variantId, productId: 'p1', stockAvailable: { gte: 2 } },
      }));
    } else {
      expect(prisma.productVariant.updateMany).not.toHaveBeenCalled();
    }
    expect(offers.getActiveOfferForProduct).not.toHaveBeenCalled();
  });

  it.each([1, 2])('cotiza y compra sin dirección para %i tiendas', async (stores) => {
    process.env.DELIVERY_ENABLED = 'false';
    try {
      const items = Array.from({ length: stores }, (_, i) => ({ productId: 'p' + i, quantity: 1 }));
      prisma.product.findMany.mockResolvedValue(items.map(({ productId }, i) =>
        product(productId, '100', seller('s' + i, 'La Paz', 'LA_PAZ', { pickupZoneId: null }))));
      const quote = await service.quote('user1', items);
      expect(quote).toMatchObject({ fulfillmentMode: 'COORDINATED', deliveryType: null, canCheckout: true, shipments: [] });
      expect(quote.stores).toHaveLength(stores);
      expect(quote.totalAmount.toString()).toBe(String(stores * 102));
      const checkout = await service.checkout('user1', items);
      expect(checkout).toMatchObject({ fulfillmentMode: 'COORDINATED', shipments: [] });
      expect(checkout.orders).toHaveLength(stores);
      for (const order of checkout.orders) {
        expect(order).toMatchObject({ fulfillmentMode: 'COORDINATED', shipmentId: null });
        expect(order.serviceFeeAmount.toString()).toBe('2');
      }
      expect(checkout.paymentIntent.deliveryAmount.toString()).toBe('0');
      expect(prisma.buyerAddress.findUnique).not.toHaveBeenCalled();
      expect(pricing.quote).not.toHaveBeenCalled();
      expect(intents.scheduleRelease).toHaveBeenCalledWith(checkout.paymentIntent.id, expect.any(Date));
    } finally {
      process.env.DELIVERY_ENABLED = 'true';
    }
  });

  it('compra desde un live con el marketplace apagado y publica la reserva aunque microlive falle', async () => {
    prisma.appSetting.findUnique.mockResolvedValue(null);
    prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
    prisma.liveProduct = { findFirst: jest.fn().mockResolvedValue({ livePrice: 90, live: { status: 'LIVE', sellerId: 's1' } }) };
    liveRequest.mockRejectedValueOnce(new Error('timeout'));
    await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1, liveId: 'live' }], 'addr1'))
      .resolves.toMatchObject({ orders: [{ liveId: 'live' }] });
    expect(liveRequest).toHaveBeenCalledWith('POST', '/v1/rooms/room/events', expect.objectContaining({
      event: 'live.product.stock',
      payload: { liveId: 'live', productId: 'p1', stockAvailable: 0, reserved: 1 },
    }));
  });

  it('un producto local: total = producto + costo fijo de delivery, un solo QR', async () => {
    prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);

    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 2 }], 'addr1');

    expect(deleteDetail).toHaveBeenCalledWith('/products/p1');
    expect(deleteDetail.mock.invocationCallOrder[0]).toBeGreaterThan(prisma.product.updateMany.mock.invocationCallOrder[0]);
    expect(intents.generateQr).toHaveBeenCalledTimes(1);
    expect(intents.generateQr.mock.calls[0][1].toString()).toBe('217'); // 200 + 15 envío + 1 tarifa de servicio
    expect(res.paymentIntent.itemsAmount.toString()).toBe('200');
    expect(res.paymentIntent.deliveryAmount.toString()).toBe('15');
    expect(res.orders).toHaveLength(1);
    expect(res.paymentIntent.serviceFeeAmount.toString()).toBe('2');
    expect(res.orders[0].totalAmount.toString()).toBe('200'); // la orden NO incluye el envío ni la tarifa
    expect(res.shipments).toHaveLength(1);
  });

  it('varias tiendas de la misma ciudad comparten UN envío y pagan UN delivery', async () => {
    prisma.product.findMany.mockResolvedValue([
      product('p1', '100', seller('s1', 'La Paz')),
      product('p2', '50', seller('s2', ' la paz ')), // mismo destino aunque esté escrito distinto
    ]);

    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1');

    expect(pricing.quote).toHaveBeenCalledTimes(1);
    expect(res.shipments).toHaveLength(1);
    expect(res.orders.every((o: any) => o.shipmentId === res.shipments[0].id)).toBe(true);
    expect(res.paymentIntent.totalAmount.toString()).toBe('169'); // 150 + 15 + 2 productos × 1
  });

  it('La Paz y El Alto son la misma zona: un solo envío, con la tarifa más alta de sus ciudades', async () => {
    prisma.product.findMany.mockResolvedValue([
      product('p1', '100', seller('s1', 'La Paz')),
      product('p2', '50', seller('s2', 'El Alto')),
    ]);
    pricing.quote.mockResolvedValueOnce(quote(15)).mockResolvedValueOnce(quote(18));

    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1');

    expect(res.shipments).toHaveLength(1);
    expect(res.shipments[0].originZone).toBe('LA_PAZ:la paz el alto');
    expect(res.shipments[0].destZone).toBe('LA_PAZ:la paz el alto');
    expect(res.paymentIntent.deliveryAmount.toString()).toBe('18');
    expect(res.paymentIntent.totalAmount.toString()).toBe('172');
  });

  it('guarda la oferta aplicada en la orden (para devolver el cupo si el QR vence)', async () => {
    prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
    offers.getActiveOfferForProduct.mockResolvedValue({ id: 'off1' });
    offers.computeEffectivePrice.mockReturnValue(80);
    prisma.offer.findUnique.mockResolvedValue({ id: 'off1' });

    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');

    expect(res.orders[0].offerId).toBe('off1');
  });

  it('una tienda de otra ciudad crea un envío interciudad aparte con su recargo', async () => {
    prisma.product.findMany.mockResolvedValue([
      product('p1', '100', seller('s1', 'La Paz')),
      product('p2', '80', seller('s2', 'Cochabamba', 'COCHABAMBA')),
    ]);
    pricing.quote
      .mockResolvedValueOnce(quote(15))
      .mockResolvedValueOnce(quote(50, true, 35)); // 15 delivery + 25 envío + 10 delivery extra

    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1');

    expect(res.shipments).toHaveLength(2);
    const inter = res.shipments.find((s: any) => s.isIntercity);
    expect(inter.originCity).toBe('Cochabamba');
    expect(inter.intercityFee.toString()).toBe('35');
    expect(res.paymentIntent.deliveryAmount.toString()).toBe('65');
    expect(res.paymentIntent.totalAmount.toString()).toBe('249');
  });

  it('aplica la oferta activa al precio de la orden y registra la venta de la oferta en la transacción', async () => {
    prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
    offers.getActiveOfferForProduct.mockResolvedValue({ id: 'off1' });
    offers.computeEffectivePrice.mockReturnValue(80);
    prisma.offer.findUnique.mockResolvedValue({ id: 'off1' });

    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 2 }], 'addr1');

    expect(res.orders[0].totalAmount.toString()).toBe('160');
    expect(offers.applyOfferSale).toHaveBeenCalledWith(prisma, { id: 'off1' }, 2);
  });

  it('fusiona cantidades del mismo producto repetido', async () => {
    prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz'))]);
    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p1', quantity: 2 }], 'addr1');
    expect(res.orders).toHaveLength(1);
    expect(res.orders[0].quantity).toBe(3);
  });

  describe('validaciones (no reservan stock ni generan QR)', () => {
    afterEach(() => {
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('dirección de otro comprador', async () => {
      prisma.buyerAddress.findUnique.mockResolvedValue({ ...address, buyerId: 'otro' });
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('Dirección de entrega no encontrada');
    });

    it('producto inexistente', async () => {
      prisma.product.findMany.mockResolvedValue([]);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow(NotFoundException);
    });

    it('producto propio', async () => {
      const s = seller('s1', 'La Paz', 'LA_PAZ', { userId: 'user1' });
      prisma.product.findMany.mockResolvedValue([product('p1', '10', s)]);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('No puedes comprar tu propio producto');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
    });

    it('tienda sin ubicación de recojo (zona + pin)', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz', 'LA_PAZ', { pickupZoneId: null }))]);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('aún no configuró su ubicación de recojo');
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz', 'LA_PAZ', { pickupLat: null }))]);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('aún no configuró su ubicación de recojo');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
    });

    it('dirección vieja sin zona o sin pin: pide completarla y no reserva stock', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz'))]);
      prisma.buyerAddress.findUnique.mockResolvedValue({ ...address, zoneId: null, zone: null });
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('elige tu zona y marca tu ubicación');
      prisma.buyerAddress.findUnique.mockResolvedValue({ ...address, lat: null });
      await expect(service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('elige tu zona y marca tu ubicación');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('zona desactivada por el admin: pide elegir otra', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz'))]);
      prisma.buyerAddress.findUnique.mockResolvedValue({ ...address, zone: { ...zone, isActive: false } });
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('elige otra zona');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
    });

    it('límite de ventas del plan contando este checkout', async () => {
      const s = seller('s1', 'La Paz', 'LA_PAZ', { subscription: { salesLimitPerPeriod: 3 } });
      prisma.product.findMany.mockResolvedValue([product('p1', '10', s), product('p2', '10', s)]);
      prisma.orderTicket.count.mockResolvedValue(2); // 2 + 2 nuevas > 3
      await expect(
        service.checkout('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1'),
      ).rejects.toThrow('superó su límite de ventas');
    });

    it('ruta interciudad sin tarifa configurada', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'Tarija', 'TARIJA'))]);
      pricing.quote.mockRejectedValue(new BadRequestException('No hay envíos disponibles entre estas ciudades'));
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('No hay envíos disponibles entre estas ciudades');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('reserva de stock y rollback', () => {
    it('si un producto se queda sin stock a mitad de la reserva, devuelve lo ya reservado', async () => {
      prisma.product.findMany.mockResolvedValue([
        product('p1', '10', seller('s1', 'La Paz')),
        product('p2', '10', seller('s1', 'La Paz')),
      ]);
      prisma.product.updateMany
        .mockResolvedValueOnce({ count: 1 }) // reserva p1
        .mockResolvedValueOnce({ count: 0 }) // p2 sin stock
        .mockResolvedValue({ count: 1 }); // rollback

      await expect(
        service.checkout('user1', [{ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 1 }], 'addr1'),
      ).rejects.toThrow('Stock agotado');

      expect(prisma.product.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'p1' },
        data: { stockAvailable: { increment: 2 }, stockReserved: { decrement: 2 } },
      });
      expect(deleteDetail.mock.calls).toEqual([['/products/p1']]);
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('si la pasarela falla al generar el QR, libera el stock y no crea nada', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz'))]);
      intents.generateQr.mockRejectedValue(new Error('gateway caída'));

      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 3 }], 'addr1')).rejects.toThrow(
        'Fallo al generar la orden o el código QR. El stock fue liberado.',
      );
      expect(prisma.paymentIntent.create).not.toHaveBeenCalled();
      expect(prisma.product.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'p1' },
        data: { stockAvailable: { increment: 3 }, stockReserved: { decrement: 3 } },
      });
      expect(deleteDetail.mock.calls).toEqual([['/products/p1'], ['/products/p1']]);
    });

    it('si falla la transacción (p. ej. la oferta se agotó), libera el stock', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz'))]);
      offers.getActiveOfferForProduct.mockResolvedValue({ id: 'off1' });
      offers.computeEffectivePrice.mockReturnValue(8);
      offers.applyOfferSale.mockRejectedValue(new BadRequestException('Límite de ventas'));

      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('Límite de ventas');
      expect(prisma.product.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'p1' },
        data: { stockAvailable: { increment: 1 }, stockReserved: { decrement: 1 } },
      });
    });
  });

  it('los montos se redondean a 2 decimales sin perder centavos', async () => {
    prisma.product.findMany.mockResolvedValue([product('p1', '33.33', seller('s1', 'La Paz'))]);
    pricing.quote.mockResolvedValue(quote(12.5));
    const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 3 }], 'addr1');
    expect(res.paymentIntent.itemsAmount.toString()).toBe('99.99');
    expect(res.paymentIntent.totalAmount.toString()).toBe('114.49');
  });

  describe('tallas (stock único por producto)', () => {
    const sized = (extra: any = {}) =>
      product('p1', '100', seller('s1', 'La Paz', 'LA_PAZ', { subscription: { salesLimitPerPeriod: 100, commissionPercentage: new Prisma.Decimal(5) } }), {
        measurements: { unit: 'cm', sizes: { S: { largo: 68 }, M: { largo: 70 } } },
        ...extra,
      });

    it('exige la talla si el producto tiene tallas', async () => {
      prisma.product.findMany.mockResolvedValue([sized()]);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('Elige una talla');
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('rechaza una talla que no existe y normaliza mayúsculas', async () => {
      prisma.product.findMany.mockResolvedValue([sized()]);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1, size: 'XL' }], 'addr1')).rejects.toThrow('La talla XL no existe');
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1, size: 'm' }], 'addr1');
      expect(res.orders[0].size).toBe('M');
    });

    it('rechaza talla en un producto sin tallas', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1, size: 'M' }], 'addr1')).rejects.toThrow('no se vende por talla');
    });

    it('dos tallas del mismo producto: una orden por talla, el stock se valida sumando ambas', async () => {
      prisma.product.findMany.mockResolvedValue([sized({ stockAvailable: 3 })]);
      await expect(
        service.checkout('user1', [{ productId: 'p1', quantity: 2, size: 'S' }, { productId: 'p1', quantity: 2, size: 'M' }], 'addr1'),
      ).rejects.toThrow('Stock insuficiente');

      prisma.product.findMany.mockResolvedValue([sized({ stockAvailable: 4 })]);
      const res: any = await service.checkout(
        'user1',
        [{ productId: 'p1', quantity: 1, size: 'S' }, { productId: 'p1', quantity: 1, size: 'S' }, { productId: 'p1', quantity: 2, size: 'M' }],
        'addr1',
      );
      expect(res.orders.map((o: any) => [o.size, o.quantity])).toEqual([['S', 2], ['M', 2]]);
      expect(res.paymentIntent.itemsAmount.toString()).toBe('400');
    });

    it('congela en la orden el % de comisión del plan de la tienda', async () => {
      prisma.product.findMany.mockResolvedValue([sized()]);
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1, size: 'S' }], 'addr1');
      expect(res.orders[0].commissionPercentage.toString()).toBe('0');
    });
  });

  describe('quote (cotización sin QR)', () => {
    it('cotiza productos + envío sin reservar stock ni generar QR', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 2 }], 'addr1');

      expect(intents.generateQr).not.toHaveBeenCalled();
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(prisma.paymentIntent.create).not.toHaveBeenCalled();
      expect(res.itemsAmount.toString()).toBe('200');
      expect(res.deliveryAmount.toString()).toBe('15');
      expect(res.serviceFeeAmount.toString()).toBe('2');
      expect(res.totalAmount.toString()).toBe('217');
      expect(res.shipments).toHaveLength(1);
      expect(res.shipments[0]).toEqual(expect.objectContaining({ originCity: 'La Paz', destCity: 'La Paz', isIntercity: false, sellerIds: ['s1'] }));
      expect(res.errors).toEqual([]);
      expect(res.canCheckout).toBe(true);
    });

    it('da el mismo total que el checkout', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '33.33', seller('s1', 'La Paz')), product('p2', '10', seller('s2', 'Santa Cruz', 'SANTA_CRUZ'))]);
      pricing.quote.mockImplementation(async (origin: any) => (origin.department === 'SANTA_CRUZ' ? quote(50, true, 35) : quote(12.5)));
      const items = [{ productId: 'p1', quantity: 3 }, { productId: 'p2', quantity: 1 }];
      const q: any = await service.quote('user1', items, 'addr1');
      const c: any = await service.checkout('user1', items, 'addr1');
      expect(q.totalAmount.toString()).toBe(c.paymentIntent.totalAmount.toString());
      expect(q.shipments).toHaveLength(2);
      expect(q.shipments.find((s: any) => s.isIntercity).intercityFee.toString()).toBe('35');
    });

    it('no corta en el primer error: lista cada producto que no se puede comprar y cotiza el resto', async () => {
      prisma.product.findMany.mockResolvedValue([
        product('p1', '100', seller('s1', 'La Paz')),
        product('p2', '50', seller('s2', 'La Paz', 'LA_PAZ', { pickupZoneId: null })),
        product('p3', '20', seller('s3', 'La Paz'), { stockAvailable: 1 }),
      ]);
      const res: any = await service.quote(
        'user1',
        [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }, { productId: 'p3', quantity: 5 }, { productId: 'nope', quantity: 1 }],
        'addr1',
      );
      expect(res.items.map((i: any) => i.productId)).toEqual(['p1']);
      expect(res.errors.map((e: any) => e.productId).sort()).toEqual(['nope', 'p2', 'p3']);
      expect(res.errors.find((e: any) => e.productId === 'p2').message).toContain('ubicación de recojo');
      expect(res.totalAmount.toString()).toBe('117'); // solo p1: 100 + 15 + 2
      expect(res.canCheckout).toBe(false);
    });

    it('sin tarifa de envío para una tienda: sus productos van a errors', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz')), product('p2', '50', seller('s2', 'Tarija', 'TARIJA'))]);
      pricing.quote.mockImplementation(async (origin: any) => {
        if (origin.department === 'TARIJA') throw new BadRequestException('No hay envíos disponibles entre estas ciudades');
        return quote(15);
      });
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1');
      expect(res.errors).toEqual([{ productId: 'p2', size: null, message: 'No hay envíos disponibles entre estas ciudades' }]);
      expect(res.shipments).toHaveLength(1);
      expect(res.totalAmount.toString()).toBe('117');
    });

    it('la dirección debe ser del comprador', async () => {
      prisma.buyerAddress.findUnique.mockResolvedValue({ ...address, buyerId: 'otro' });
      await expect(service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('Dirección de entrega no encontrada');
    });
  });

  describe('delivery prioritario', () => {
    // Tarifas de prueba: normal 15 / prioritario 25 (El Alto 18 / 30). Interciudad sin prioritario.
    const typedQuote = async (origin: any, dest: any, type: string = 'STANDARD') => {
      const intercity = origin.department !== dest.department;
      if (intercity && type === 'PRIORITY') {
        throw new BadRequestException('El delivery prioritario solo está disponible para envíos dentro de la misma ciudad');
      }
      const alto = String(origin.city).toLowerCase().includes('alto');
      const fee = type === 'PRIORITY' ? (alto ? 30 : 25) : alto ? 18 : 15;
      const extra = intercity ? 35 : 0;
      return { ...quote(fee + extra, intercity, extra), deliveryType: type };
    };

    beforeEach(() => pricing.quote.mockImplementation(typedQuote));

    it('por defecto cotiza y cobra el delivery normal (STANDARD)', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(pricing.quote.mock.calls[0][2]).toBe('STANDARD');
      expect(res.shipments[0].deliveryType).toBe('STANDARD');
      expect(intents.generateQr.mock.calls[0][1].toString()).toBe('117');
    });

    it('PRIORITY: el QR cobra productos + tarifa prioritaria y el envío queda marcado', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 2 }], 'addr1', 'PRIORITY' as any);

      expect(pricing.quote.mock.calls[0][2]).toBe('PRIORITY');
      expect(intents.generateQr).toHaveBeenCalledTimes(1);
      expect(intents.generateQr.mock.calls[0][1].toString()).toBe('227');
      expect(intents.generateQr.mock.calls[0][2]).toContain('envío prioritario');
      expect(res.paymentIntent.itemsAmount.toString()).toBe('200');
      expect(res.paymentIntent.deliveryAmount.toString()).toBe('25');
      expect(res.paymentIntent.totalAmount.toString()).toBe('227');
      expect(res.shipments).toHaveLength(1);
      expect(res.shipments[0].deliveryType).toBe('PRIORITY');
      expect(res.shipments[0].deliveryFee.toString()).toBe('25');
      // la orden sigue siendo solo productos: el escrow del vendedor no incluye el delivery
      expect(res.orders[0].totalAmount.toString()).toBe('200');
    });

    it('PRIORITY lleva un solo paquete: varios productos de UNA tienda van en un envío directo', async () => {
      const s = seller('s1', 'El Alto');
      prisma.product.findMany.mockResolvedValue([product('p1', '100', s), product('p2', '50', s)]);
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1', 'PRIORITY' as any);
      expect(res.shipments).toHaveLength(1);
      expect(res.shipments[0].deliveryFee.toString()).toBe('30');
      expect(res.paymentIntent.totalAmount.toString()).toBe('182'); // 150 + 30 + 2
      // El prioritario va directo tienda → comprador: no pasa por el depósito
      expect(res.shipments[0].originWarehouseId).toBeNull();
      expect(res.shipments[0].estimatedDispatchDate).toBeNull();
    });

    it('PRIORITY con dos tiendas: rechaza (un solo paquete) sin reservar stock ni generar QR', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz')), product('p2', '50', seller('s2', 'El Alto'))]);
      await expect(
        service.checkout('user1', [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1', 'PRIORITY' as any),
      ).rejects.toThrow(MSG_PRIORITY_SINGLE_STORE);
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('PRIORITY con una tienda de otra ciudad: rechaza sin reservar stock ni generar QR', async () => {
      prisma.product.findMany.mockResolvedValue([product('p2', '50', seller('s2', 'Santa Cruz', 'SANTA_CRUZ'))]);
      await expect(
        service.checkout('user1', [{ productId: 'p2', quantity: 1 }], 'addr1', 'PRIORITY' as any),
      ).rejects.toThrow('solo está disponible para envíos dentro de la misma ciudad');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(intents.generateQr).not.toHaveBeenCalled();
      expect(prisma.paymentIntent.create).not.toHaveBeenCalled();
    });

    it('PRIORITY en una ciudad sin tarifa prioritaria: rechaza sin reservar stock', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      pricing.quote.mockImplementation(async (_o: any, _d: any, type: string) => {
        if (type === 'PRIORITY') throw new BadRequestException('El delivery prioritario no está disponible en esta ciudad');
        return { ...quote(15), deliveryType: type };
      });
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'PRIORITY' as any)).rejects.toThrow(
        'El delivery prioritario no está disponible en esta ciudad',
      );
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('si la pasarela responde con error (API key, caída): libera el stock y responde 502 PAYMENT_PROVIDER_ERROR', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz'))]);
      intents.generateQr.mockRejectedValue(new PaymentProviderException('QR', 'API Key invalida o inactiva', 401));

      const err: any = await service.checkout('user1', [{ productId: 'p1', quantity: 2 }], 'addr1').catch((e) => e);
      expect(err).toBeInstanceOf(PaymentProviderException);
      expect(err.getStatus()).toBe(502);
      expect(err.getResponse().code).toBe('PAYMENT_PROVIDER_ERROR');
      expect(prisma.paymentIntent.create).not.toHaveBeenCalled();
      expect(prisma.product.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'p1' },
        data: { stockAvailable: { increment: 2 }, stockReserved: { decrement: 2 } },
      });
    });

    it('si la pasarela falla con PRIORITY, libera el stock igual que el normal', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      intents.generateQr.mockRejectedValue(new Error('gateway down'));
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 3 }], 'addr1', 'PRIORITY' as any)).rejects.toThrow(
        'Fallo al generar la orden o el código QR',
      );
      const calls = prisma.product.updateMany.mock.calls;
      expect(calls[calls.length - 1][0].data).toEqual({ stockAvailable: { increment: 3 }, stockReserved: { decrement: 3 } });
    });

    it('quote: trae las dos opciones con su total para el selector', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(res.deliveryType).toBe('STANDARD');
      expect(res.deliveryError).toBeNull();
      expect(res.totalAmount.toString()).toBe('117');
      const [std, prio] = res.deliveryOptions;
      expect(std).toEqual(expect.objectContaining({ type: 'STANDARD', available: true, reason: null }));
      expect(std.deliveryAmount.toString()).toBe('15');
      expect(prio).toEqual(expect.objectContaining({ type: 'PRIORITY', available: true, reason: null }));
      expect(prio.deliveryAmount.toString()).toBe('25');
      expect(prio.totalAmount.toString()).toBe('127');
      expect(res.canCheckout).toBe(true);
    });

    it('quote PRIORITY: montos y envíos con la tarifa prioritaria, igual que el checkout', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '33.33', seller('s1', 'La Paz'))]);
      const items = [{ productId: 'p1', quantity: 3 }];
      const q: any = await service.quote('user1', items, 'addr1', 'PRIORITY' as any);
      const c: any = await service.checkout('user1', items, 'addr1', 'PRIORITY' as any);
      expect(q.deliveryType).toBe('PRIORITY');
      expect(q.shipments[0].deliveryType).toBe('PRIORITY');
      expect(q.deliveryAmount.toString()).toBe('25');
      expect(q.totalAmount.toString()).toBe(c.paymentIntent.totalAmount.toString());
      expect(q.canCheckout).toBe(true);
    });

    it('quote PRIORITY no disponible (interciudad): montos del normal, deliveryError y canCheckout=false', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'Santa Cruz', 'SANTA_CRUZ'))]);
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'PRIORITY' as any);
      expect(res.errors).toEqual([]);
      expect(res.deliveryType).toBe('STANDARD');
      expect(res.deliveryError).toContain('solo está disponible para envíos dentro de la misma ciudad');
      expect(res.totalAmount.toString()).toBe('152'); // 100 + 15 + 35 interciudad + 2 tarifa
      expect(res.deliveryOptions[1]).toEqual(
        expect.objectContaining({ type: 'PRIORITY', available: false, deliveryAmount: null, totalAmount: null }),
      );
      expect(res.deliveryOptions[1].reason).toContain('misma ciudad');
      expect(res.canCheckout).toBe(false);
    });
  });

  describe('valor de compra (capital) de la venta', () => {
    it('copia el costo del producto a la orden (unitario y × cantidad, también al fusionar líneas)', async () => {
      prisma.product.findMany.mockResolvedValue([
        product('p1', '100', seller('s1', 'La Paz'), { costPrice: new Prisma.Decimal('60.5') }),
        product('p2', '50', seller('s1', 'La Paz')), // sin costo cargado
      ]);
      await service.checkout('user1', [{ productId: 'p1', quantity: 2 }, { productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], 'addr1');

      const data = prisma.paymentIntent.create.mock.calls[0][0].data;
      const o1 = data.orders.create.find((o: any) => o.productId === 'p1');
      const o2 = data.orders.create.find((o: any) => o.productId === 'p2');
      expect(o1.quantity).toBe(3);
      expect(o1.unitCost.toString()).toBe('60.5');
      expect(o1.costAmount.toString()).toBe('181.5');
      expect(o2.unitCost).toBeNull();
      expect(o2.costAmount).toBeNull();
    });

    it('el costo no depende de la oferta: el precio baja, el capital no', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'), { costPrice: new Prisma.Decimal('40') })]);
      offers.getActiveOfferForProduct.mockResolvedValue({ id: 'of1' });
      offers.computeEffectivePrice.mockReturnValue(new Prisma.Decimal('80'));
      await service.checkout('user1', [{ productId: 'p1', quantity: 2 }], 'addr1');
      const order = prisma.paymentIntent.create.mock.calls[0][0].data.orders.create[0];
      expect(order.totalAmount.toString()).toBe('160');
      expect(order.costAmount.toString()).toBe('80');
    });

    it('pide el costo a la base (omit global) y no lo devuelve al comprador', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(prisma.product.findMany.mock.calls[0][0].omit).toEqual({ costPrice: false });
      expect(prisma.paymentIntent.create.mock.calls[0][0].include.orders).toEqual({ omit: { unitCost: true, costAmount: true, sourceSaleOfferId: true } });
    });

    it('la cotización no expone el costo', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'), { costPrice: new Prisma.Decimal('40') })]);
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(JSON.stringify(res)).not.toMatch(/cost/i);
    });
  });

  it('rechaza los parámetros de envío si delivery está apagado', async () => {
    process.env.DELIVERY_ENABLED = 'false';
    try {
      const message = 'El envío por la app no está disponible; coordina la entrega con el vendedor';
      await expect(service.quote('user1', [], 'addr1')).rejects.toThrow(message);
      await expect(service.quote('user1', [], undefined, 'STANDARD')).rejects.toThrow(message);
      await expect(service.checkout('user1', [], undefined, undefined, { receptionFrom: '15:00' })).rejects.toThrow(message);
      expect(prisma.buyerAddress.findUnique).not.toHaveBeenCalled();
    } finally {
      process.env.DELIVERY_ENABLED = 'true';
    }
  });

  describe('tarifa de servicio por tienda', () => {
    it('3 unidades del mismo producto pagan 2 Bs', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz'))]);
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 3 }], 'addr1');
      expect(res.paymentIntent.serviceFeeAmount.toString()).toBe('2');
      expect(intents.generateQr.mock.calls[0][1].toString()).toBe('47'); // 30 + 15 + 2
      expect(res.orders[0].serviceFeeAmount.toString()).toBe('2');
    });

    it('dos tallas del mismo producto pagan 2 Bs (la tarifa va en la primera orden)', async () => {
      prisma.product.findMany.mockResolvedValue([
        product('p1', '100', seller('s1', 'La Paz'), { measurements: { unit: 'cm', sizes: { S: { largo: 68 }, M: { largo: 70 } } } }),
      ]);
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1, size: 'S' }, { productId: 'p1', quantity: 1, size: 'M' }], 'addr1');
      expect(res.orders).toHaveLength(2);
      expect(res.orders.map((o: any) => o.serviceFeeAmount.toString())).toEqual(['2', '0']);
      expect(res.paymentIntent.serviceFeeAmount.toString()).toBe('2');
      expect(res.paymentIntent.totalAmount.toString()).toBe('217');
    });

    it('productos de tiendas distintas: 2 Bs por tienda, una sola vez en el QR', async () => {
      prisma.product.findMany.mockResolvedValue([
        product('p1', '10', seller('s1', 'La Paz')),
        product('p2', '20', seller('s2', 'La Paz')),
        product('p3', '30', seller('s3', 'Cochabamba', 'COCHABAMBA')),
      ]);
      pricing.quote.mockImplementation(async (o: any) => (o.department === 'COCHABAMBA' ? quote(50, true, 35) : quote(15)));
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 1 }, { productId: 'p3', quantity: 1 }], 'addr1');
      expect(res.paymentIntent.serviceFeeAmount.toString()).toBe('6');
      expect(res.paymentIntent.totalAmount.toString()).toBe('141'); // 70 + 65 + 6
      expect(intents.generateQr).toHaveBeenCalledTimes(1);
      // el monto del escrow de cada orden no incluye la tarifa
      expect(res.orders.find((o: any) => o.productId === 'p1').totalAmount.toString()).toBe('20');
    });

    it('la cotización muestra la tarifa por separado e igual al checkout', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '10', seller('s1', 'La Paz')), product('p2', '5', seller('s1', 'La Paz'))]);
      const items = [{ productId: 'p1', quantity: 4 }, { productId: 'p2', quantity: 1 }];
      const q: any = await service.quote('user1', items, 'addr1');
      const c: any = await service.checkout('user1', items, 'addr1');
      expect(q.serviceFeeAmount.toString()).toBe('2');
      expect(q.stores.map((store) => store.sellerId)).toEqual(['s1']);
      expect(q.items.map((i: any) => i.serviceFee.toString())).toEqual(['2', '0']);
      expect(q.totalAmount.toString()).toBe(c.paymentIntent.totalAmount.toString());
      expect(q.deliveryOptions[0].totalAmount.toString()).toBe('62'); // 45 + 15 + 2
    });

  });

  describe('planes: comisión congelada en la orden', () => {
    it('con una suscripción vigente usa la comisión congelada de la suscripción', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      prisma.sellerSubscription.findFirst.mockResolvedValue({
        id: 'sub1',
        status: 'ACTIVE',
        billingPeriod: 'ANNUAL',
        commissionSnapshot: new Prisma.Decimal('2.5'),
        currentPeriodEnd: new Date(Date.now() + 86400000),
        plan: { id: 'pro', code: 'PRO', name: 'Pro', salesLimitPerPeriod: null, activeProductsLimit: null },
      });
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(res.orders[0].commissionPercentage.toString()).toBe('0');
    });

    it('plan sin límite de ventas (null) no cuenta ventas', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz', 'LA_PAZ', { subscription: { salesLimitPerPeriod: null } }))]);
      prisma.orderTicket.count.mockResolvedValue(999999);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).resolves.toBeDefined();
    });
  });

  describe('depósito (delivery estándar)', () => {
    it('el envío estándar queda asignado al depósito de su zona con fecha de salida', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(res.shipments[0].originWarehouseId).toBe('wh-LA_PAZ:la paz el alto');
      expect(res.shipments[0].destWarehouseId).toBeNull();
      expect(res.shipments[0].estimatedDispatchDate).toBeInstanceOf(Date);
    });

    it('interciudad: necesita depósito en origen y en destino', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'Cochabamba', 'COCHABAMBA'))]);
      pricing.quote.mockResolvedValue(quote(50, true, 35));
      const res: any = await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(res.shipments[0].originWarehouseId).toMatch(/^wh-COCHABAMBA:/);
      expect(res.shipments[0].destWarehouseId).toBe('wh-LA_PAZ:la paz el alto');
    });

    it('sin depósito en la zona: el estándar no se puede comprar (y no reserva stock)', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      prisma.warehouse.findFirst.mockResolvedValue(null);
      await expect(service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1')).rejects.toThrow('Todavía no hay depósito');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('cotización sin depósito: STANDARD no disponible con motivo y no se puede pagar', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      prisma.warehouse.findFirst.mockResolvedValue(null);
      pricing.quote.mockImplementation(async (_o: any, _d: any, type: string) => ({ ...quote(type === 'PRIORITY' ? 25 : 15), deliveryType: type ?? 'STANDARD' }));
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      expect(res.deliveryOptions[0]).toEqual(expect.objectContaining({ type: 'STANDARD', available: false }));
      expect(res.deliveryOptions[0].reason).toContain('Todavía no hay depósito');
      expect(res.deliveryError).toContain('Todavía no hay depósito');
      expect(res.canCheckout).toBe(false);
      // el prioritario sigue disponible (no pasa por el depósito)
      expect(res.deliveryOptions[1].available).toBe(true);
    });
  });
  describe('zona, horario de recepción y tiempo estimado (reparto de la tarde)', () => {
    it('el envío guarda la zona y el pin de entrega, sin dirección escrita', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      const shipment = prisma.paymentIntent.create.mock.calls[0][0].data.shipments.create[0];
      expect(shipment.dropoffZoneId).toBe('z-sop');
      expect(shipment.dropoffLat.toString()).toBe('-16.5103');
      expect(shipment).not.toHaveProperty('dropoffAddress');
    });

    it('usa el horario de la dirección y lo copia al envío', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      prisma.buyerAddress.findUnique.mockResolvedValue({ ...address, receptionFrom: '15:00', receptionTo: '18:00' });
      await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      const shipment = prisma.paymentIntent.create.mock.calls[0][0].data.shipments.create[0];
      expect(shipment.receptionFrom).toBe('15:00');
      expect(shipment.receptionTo).toBe('18:00');
    });

    it('el horario del checkout reemplaza al de la dirección', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      prisma.buyerAddress.findUnique.mockResolvedValue({ ...address, receptionFrom: '15:00', receptionTo: '18:00' });
      await service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'STANDARD' as any, { receptionFrom: '16:00', receptionTo: '19:00' });
      const shipment = prisma.paymentIntent.create.mock.calls[0][0].data.shipments.create[0];
      expect(shipment.receptionFrom).toBe('16:00');
      expect(shipment.receptionTo).toBe('19:00');
    });

    it('cotización: franja de entrega = reparto de la tarde ∩ horario del comprador, y minutos estimados del recorrido', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'STANDARD' as any, { receptionFrom: '12:00', receptionTo: '16:30' });
      expect(res.shipments[0].deliveryWindow).toEqual({ from: '14:00', to: '16:30' });
      expect(res.shipments[0].estimatedDeliveryDate).toBe(res.shipments[0].estimatedDispatchDate);
      expect(res.shipments[0].estimatedTravelMinutes).toBeGreaterThanOrEqual(1);
      expect(res.dropoffZone).toEqual(expect.objectContaining({ code: 'SOP', color: '#1E88E5' }));
      expect(res.canCheckout).toBe(true);
    });

    it('horario de recepción que no coincide con la tarde: estándar no disponible, prioritario sí', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      pricing.quote.mockImplementation(async (_o: any, _d: any, type: string) => ({ ...quote(type === 'PRIORITY' ? 25 : 15), deliveryType: type ?? 'STANDARD' }));
      const res: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'STANDARD' as any, { receptionFrom: '08:00', receptionTo: '12:00' });
      expect(res.deliveryOptions[0].available).toBe(false);
      expect(res.deliveryOptions[0].reason).toContain('no coincide con el reparto de la tarde');
      expect(res.deliveryOptions[1].available).toBe(true);
      expect(res.canCheckout).toBe(false);
      await expect(
        service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'STANDARD' as any, { receptionFrom: '08:00', receptionTo: '12:00' }),
      ).rejects.toThrow('no coincide con el reparto de la tarde');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(intents.generateQr).not.toHaveBeenCalled();
    });

    it('horario inválido: 400 antes de tocar stock', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      await expect(
        service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'STANDARD' as any, { receptionFrom: '18:00', receptionTo: '15:00' }),
      ).rejects.toThrow('posterior');
      await expect(
        service.checkout('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'STANDARD' as any, { receptionFrom: '15:00', receptionTo: '15:30' }),
      ).rejects.toThrow('al menos 60 minutos');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
    });

    it('el horario no cambia los montos cobrados', async () => {
      prisma.product.findMany.mockResolvedValue([product('p1', '100', seller('s1', 'La Paz'))]);
      const a: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1');
      const b: any = await service.quote('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'STANDARD' as any, { receptionFrom: '15:00', receptionTo: '17:00' });
      expect(a.totalAmount.toString()).toBe(b.totalAmount.toString());
    });
  });
});
