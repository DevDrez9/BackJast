import { ProductCacheService } from '../products/product-cache.service';
import type { Cache } from 'cache-manager';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PaymentStatus, Prisma } from '@prisma/client';
import { OrdersService, generateDeliveryCode } from './orders.service';
import { CheckoutService } from './checkout.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { SupportService } from '../support/support.service';
import { FeaturedService } from '../featured/featured.service';
import { FeaturedCreditsService } from '../featured/featured-credits.service';
import { SubscriptionsService } from '../plans/subscriptions.service';
import { CheckoutSettlementService } from './checkout-settlement.service';
import { LatePaymentService } from './late-payment.service';
import { decrypt, encryptDeterministic } from '../utils/encryption.util';

process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || 'test-secret';

/**
 * Motor de pagos y retención (escrow) con QR único por checkout:
 * webhook → PaymentIntent PAID → todas las órdenes HELD_IN_ESCROW (o ninguna),
 * PIN por envío, logs; pagos tardíos; destacados; payouts; preparación en tienda.
 */
const PLAN_5 = {
  id: 's1',
  plan: { id: 'p', code: 'PARTICULAR', name: 'Particular', salesLimitPerPeriod: 10, activeProductsLimit: null, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: new Prisma.Decimal(5) }] },
};

describe('OrdersService (QR único + escrow)', () => {
  let service: OrdersService;
  let prisma: any;
  let payments: any;
  let intents: any;
  let notifications: any;
  let chat: any;
  let featured: any;
  let subscriptions: any;
  let checkout: any;
  let featuredCredits: any;

  const webhook = (over: Partial<any> = {}) => ({
    eventType: 'QR_PAYMENT_COMPLETED',
    status: 'EXITO',
    transactionId: 'pi1',
    bankReference: 'BNB-1',
    amount: 225,
    ...over,
  });

  const paidIntent = () => ({
    id: 'pi1',
    totalAmount: new Prisma.Decimal('225'),
    buyer: { userId: 'buyerUser' },
    shipments: [
      { id: 'sh1', deliveryFee: new Prisma.Decimal('15'), intercityFee: new Prisma.Decimal('0') },
      { id: 'sh2', deliveryFee: new Prisma.Decimal('15'), intercityFee: new Prisma.Decimal('35') },
    ],
    orders: [
      { id: 'o1', buyerId: 'b1', productId: 'p1', quantity: 2, product: { sellerId: 's1', title: 'Polera', seller: { storeName:'Moda', userId: 'sellerUser1' } } },
      { id: 'o2', buyerId: 'b1', productId: 'p2', quantity: 1, product: { sellerId: 's2', title: 'Jean', seller: { userId: 'sellerUser2' } } },
    ],
  });

  const deleteDetail = jest.fn();

  beforeEach(async () => {
    deleteDetail.mockReset().mockResolvedValue(true);
    const prismaMock: any = {
      paymentIntent: { findUnique: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn() },
      orderTicket: { findUnique: jest.fn(), findMany: jest.fn(), updateMany: jest.fn(), update: jest.fn(), count: jest.fn() },
      shipment: { update: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(null) },
      product: { update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      offer: { update: jest.fn() },
      supportTicket: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), updateMany: jest.fn() },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      paymentLog: { create: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() },
      buyerProfile: { findUnique: jest.fn() },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      storeStaff: { findUnique: jest.fn().mockResolvedValue(null) },
      deliveryShift: { findMany: jest.fn().mockResolvedValue([]) },
    };
    prismaMock.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prismaMock));

    payments = { createRefund: jest.fn() };
    intents = { releaseUnpaid: jest.fn() };
    notifications = { createNotification: jest.fn() };
    chat = { markSaleConcluded: jest.fn().mockResolvedValue({ count: 1 }), linkOrderToSession: jest.fn() };
    featured = { handlePaid: jest.fn(), reviveExpired: jest.fn() };
    checkout = { checkout: jest.fn().mockResolvedValue({ ok: true }) };
    subscriptions = { handlePaid: jest.fn().mockResolvedValue('PAID'), reviveExpired: jest.fn() };
    featuredCredits = { onSaleCompleted: jest.fn().mockResolvedValue(null) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        CheckoutSettlementService,
        { provide: ProductCacheService, useValue: new ProductCacheService({ del: deleteDetail } as unknown as Cache) },
        LatePaymentService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: PaymentsService, useValue: payments },
        { provide: PaymentIntentsService, useValue: intents },
        { provide: NotificationsService, useValue: notifications },
        { provide: ChatService, useValue: chat },
        { provide: SupportService, useValue: { createTicket: jest.fn().mockResolvedValue({ id: 't1' }) } },
        { provide: FeaturedService, useValue: featured },
        { provide: CheckoutService, useValue: checkout },
        { provide: SubscriptionsService, useValue: subscriptions },
        { provide: FeaturedCreditsService, useValue: featuredCredits },
      ],
    }).compile();

    service = module.get(OrdersService);
    prisma = module.get(PrismaService);
  });

  describe('createOrder', () => {
    it('bloquea comprar y cotizar sin liveId cuando el marketplace va por chat', async () => {
      const common = new CheckoutService(prisma, intents, {} as never, {} as never, notifications, chat, {} as never);
      checkout.checkout.mockImplementation(common.checkout.bind(common));
      checkout.quote = common.quote.bind(common);
      const dto = { productId: 'p1', quantity: 1 };
      for (const action of [service.createOrder.bind(service), service.quoteOrder.bind(service)]) {
        await expect(action('user1', dto)).rejects.toMatchObject({ status: 400, response: { code: 'MARKETPLACE_CHAT_ONLY' } });
      }
    });

    it('la compra directa usa el mismo checkout del carrito (un QR, producto + envío)', async () => {
      await service.createOrder('user1', { productId: 'p1', quantity: 2, addressId: 'addr1' });
      expect(checkout.checkout).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 2 }], 'addr1', undefined, {});
    });

    it('pasa el delivery prioritario al checkout y a la cotización', async () => {
      checkout.quote = jest.fn().mockResolvedValue({ canCheckout: true });
      await service.createOrder('user1', { productId: 'p1', quantity: 1, addressId: 'addr1', deliveryType: 'PRIORITY' as any });
      expect(checkout.checkout).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'PRIORITY', {});
      await service.quoteOrder('user1', { productId: 'p1', quantity: 1, addressId: 'addr1', deliveryType: 'PRIORITY' as any });
      expect(checkout.quote).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', 'PRIORITY', {});
    });

    it('pasa el horario de recepción elegido al checkout', async () => {
      await service.createOrder('user1', { productId: 'p1', quantity: 1, addressId: 'addr1', receptionFrom: '15:00', receptionTo: '18:00' } as any);
      expect(checkout.checkout).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 1 }], 'addr1', undefined, { receptionFrom: '15:00', receptionTo: '18:00' });
    });

    it('pasa la talla elegida al checkout', async () => {
      await service.createOrder('user1', { productId: 'p1', quantity: 1, addressId: 'addr1', size: 'M' });
      expect(checkout.checkout).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 1, size: 'M' }], 'addr1', undefined, {});
    });
  });

  describe('getPaymentIntentDetail (checkout completo por su QR)', () => {
    const row = (over: any = {}) => ({
      id: 'pi1',
      purpose: 'CHECKOUT',
      status: 'AWAITING_PAYMENT',
      qrCodeUrl: 'data:qr',
      providerRef: null,
      qrExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      totalAmount: new Prisma.Decimal('225'),
      buyer: { userId: 'buyerUser' },
      seller: null,
      shipments: [{ id: 'sh1', deliveryCodeEnc: 'secreto', pickupDelivery: null, dropoffDelivery: null }],
      orders: [{ id: 'o1' }, { id: 'o2' }],
      featuredPlacement: null,
      ...over,
    });

    it('el comprador ve el QR mientras se puede pagar, con envíos y órdenes', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(row());
      const res: any = await service.getPaymentIntentDetail('pi1', 'buyerUser');
      expect(res.paymentIntent.qrCodeUrl).toBe('data:qr');
      expect(res.paymentIntent.providerRef).toBeUndefined();
      expect(res.qrData).toEqual({ qrImageBase64: 'data:qr', expirationDate: expect.any(Date) });
      expect(res.orders).toHaveLength(2);
      expect(res.shipments[0].deliveryCodeEnc).toBeUndefined(); // nunca el PIN cifrado
      expect(res.shipments[0]).toEqual(expect.objectContaining({ pickupRider: null, dropoffRider: null }));
    });

    it('sin QR cuando ya está pagado o vencido', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(row({ status: 'PAID' }));
      let res: any = await service.getPaymentIntentDetail('pi1', 'buyerUser');
      expect(res.qrData).toBeNull();
      expect(res.paymentIntent.qrCodeUrl).toBeUndefined();

      prisma.paymentIntent.findUnique.mockResolvedValue(row({ qrExpiresAt: new Date(Date.now() - 1000) }));
      res = await service.getPaymentIntentDetail('pi1', 'buyerUser');
      expect(res.qrData).toBeNull();
    });

    it('solo el dueño del QR (en destacados, la tienda)', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(row());
      await expect(service.getPaymentIntentDetail('pi1', 'otro')).rejects.toThrow(ForbiddenException);

      prisma.paymentIntent.findUnique.mockResolvedValue(row({ purpose: 'FEATURED', buyer: null, seller: { userId: 'sellerUser' } }));
      await expect(service.getPaymentIntentDetail('pi1', 'sellerUser')).resolves.toBeDefined();
    });

    it('404 si no existe', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(null);
      await expect(service.getPaymentIntentDetail('pi1', 'buyerUser')).rejects.toThrow('Pago no encontrado');
    });
  });

  describe('listados paginados', () => {
    it('mis compras: { data, total, page, limit } con la tienda de cada producto', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'b1' });
      prisma.orderTicket.count.mockResolvedValue(41);
      prisma.orderTicket.findMany.mockResolvedValue([
        { id: 'o1', product: { title: 'Polera', seller: { id: 's1', storeName: 'Tienda', logoUrl: null } }, shipment: { id: 'sh1', deliveryCodeEnc: 'x', pickupDelivery: null, dropoffDelivery: null } },
      ]);
      prisma.$transaction.mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));

      const res: any = await service.getPurchases('buyerUser', { page: 3, limit: 20 });

      expect(prisma.orderTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 40, take: 20 }));
      expect(res).toEqual(expect.objectContaining({ total: 41, page: 3, limit: 20 }));
      expect(res.data[0].product.seller.storeName).toBe('Tienda');
      expect(res.data[0].shipment.deliveryCodeEnc).toBeUndefined();
    });

    it('mis ventas: neto tras la comisión congelada (o la del plan en órdenes antiguas) y nombre del comprador', async () => {
      prisma.sellerProfile.findUnique
        .mockResolvedValueOnce({ id: 's1', deletedAt: null }) // findStoreForUser
        .mockResolvedValueOnce(PLAN_5);
      prisma.orderTicket.count.mockResolvedValue(2);
      prisma.orderTicket.findMany.mockResolvedValue([
        { id: 'o1', totalAmount: new Prisma.Decimal('200'), commissionPercentage: new Prisma.Decimal('3'), buyer: { id: 'b1', user: { email: 'daniela.rojas@gmail.com', displayName: null, profilePictureUrl: null } }, readyBy: null, shipment: { id: 'sh1', pickupDelivery: null } },
        { id: 'o2', totalAmount: new Prisma.Decimal('100'), commissionPercentage: null, buyer: { id: 'b2', user: { email: 'x@y.com', displayName: 'Ana', profilePictureUrl: null } }, readyBy: { id: 'u9', email: 'e@x', displayName: 'Lucía' }, shipment: { id: 'sh2', pickupDelivery: null } },
      ]);
      prisma.$transaction.mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));

      const res: any = await service.getSales('ownerUser', {});

      expect(res.page).toBe(1);
      expect(res.limit).toBe(20);
      expect(res.data[0].netAmount.toString()).toBe('194');
      expect(res.data[0].buyer).toEqual({ id: 'b1', displayName: 'Daniela Rojas', profilePictureUrl: null });
      expect(res.data[1].commissionPercentage.toString()).toBe('5');
      expect(res.data[1].netAmount.toString()).toBe('95');
      expect(res.data[1].readyBy).toEqual({ id: 'u9', displayName: 'Lucía' });
      expect(res.data[1].buyer.user).toBeUndefined(); // sin correo ni celular del comprador
    });

    describe('mis ventas: valor de compra y ganancia real', () => {
      const rows = () => [
        // vendido a 200 con 5% de comisión, costo 120 → neto 190, ganancia 70
        { id: 'o1', totalAmount: new Prisma.Decimal('200'), commissionPercentage: new Prisma.Decimal('5'), unitCost: new Prisma.Decimal('60'), costAmount: new Prisma.Decimal('120'), buyer: { id: 'b1', user: { email: 'a@b.com', displayName: 'Ana', profilePictureUrl: null } }, readyBy: null, shipment: { id: 'sh1', deliveryType: 'PRIORITY', pickupDelivery: null } },
        // sin costo cargado → ganancia null
        { id: 'o2', totalAmount: new Prisma.Decimal('100'), commissionPercentage: new Prisma.Decimal('5'), unitCost: null, costAmount: null, buyer: { id: 'b2', user: { email: 'c@d.com', displayName: 'Leo', profilePictureUrl: null } }, readyBy: null, shipment: { id: 'sh2', deliveryType: 'STANDARD', pickupDelivery: null } },
      ];
      beforeEach(() => {
        prisma.orderTicket.count.mockResolvedValue(2);
        prisma.orderTicket.findMany.mockResolvedValue(rows());
        prisma.$transaction.mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
      });

      it('el dueño ve unitCost, costAmount y profit = neto − costo (null sin costo)', async () => {
        prisma.sellerProfile.findUnique
          .mockResolvedValueOnce({ id: 's1', deletedAt: null })
          .mockResolvedValueOnce(PLAN_5);

        const res: any = await service.getSales('ownerUser', {});

        expect(prisma.orderTicket.findMany.mock.calls[0][0].omit).toEqual({ unitCost: false, costAmount: false });
        expect(res.data[0].netAmount.toString()).toBe('190');
        expect(res.data[0].costAmount.toString()).toBe('120');
        expect(res.data[0].unitCost.toString()).toBe('60');
        expect(res.data[0].profit.toString()).toBe('70');
        expect(res.data[0].shipment.deliveryType).toBe('PRIORITY');
        expect(res.data[1].costAmount).toBeNull();
        expect(res.data[1].profit).toBeNull();
      });

      it('el encargado NO ve el valor de compra ni la ganancia', async () => {
        prisma.sellerProfile.findUnique
          .mockResolvedValueOnce(null) // no es dueño
          .mockResolvedValueOnce(PLAN_5);
        prisma.storeStaff.findUnique.mockResolvedValue({ sellerId: 's1', isActive: true, canPrepareOrders: true, seller: { deletedAt: null } });

        const res: any = await service.getSales('staffUser', {});

        expect(prisma.orderTicket.findMany.mock.calls[0][0].omit).toEqual({ unitCost: true, costAmount: true });
        for (const o of res.data) {
          expect(o).not.toHaveProperty('unitCost');
          expect(o).not.toHaveProperty('costAmount');
          expect(o).not.toHaveProperty('profit');
          expect(o.netAmount).toBeDefined();
        }
      });

      it('filtra por tipo de delivery (prioritarios primero en la preparación)', async () => {
        prisma.sellerProfile.findUnique
          .mockResolvedValueOnce({ id: 's1', deletedAt: null })
          .mockResolvedValueOnce(PLAN_5);
        await service.getSales('ownerUser', { deliveryType: 'PRIORITY' as any });
        expect(prisma.orderTicket.findMany.mock.calls[0][0].where).toEqual({
          product: { sellerId: 's1' },
          deletedAt: null,
          shipment: { deliveryType: 'PRIORITY' },
          paymentIntent: { paidAt: { not: null } },
        });
      });

      it('BK1: por defecto solo ventas cobradas; ?includeUnpaid=true trae también las no pagadas con paidAt null', async () => {
        prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', deletedAt: null });
        prisma.orderTicket.findMany.mockResolvedValue([
          { ...rows()[0], paymentIntent: { status: 'PAID', paidAt: new Date('2026-11-04T22:16:26Z') } },
          { ...rows()[1], paymentIntent: { status: 'EXPIRED', paidAt: null } },
        ]);

        await service.getSales('ownerUser', {});
        expect(prisma.orderTicket.findMany.mock.calls[0][0].where.paymentIntent).toEqual({ paidAt: { not: null } });

        const res: any = await service.getSales('ownerUser', { includeUnpaid: true });
        expect(prisma.orderTicket.findMany.mock.calls[1][0].where).not.toHaveProperty('paymentIntent');
        expect(res.data[0]).toEqual(expect.objectContaining({ intentStatus: 'PAID', paidAt: new Date('2026-11-04T22:16:26Z') }));
        expect(res.data[1]).toEqual(expect.objectContaining({ intentStatus: 'EXPIRED', paidAt: null }));
        expect(res.data[0]).not.toHaveProperty('paymentIntent');
      });

      it('BK2: summary con los totales netos de todas las ventas cobradas, calculado en el servidor', async () => {
        prisma.sellerProfile.findUnique
          .mockResolvedValueOnce({ id: 's1', deletedAt: null })
          .mockResolvedValueOnce(PLAN_5)
          .mockResolvedValue({ id: 's1', deletedAt: null });
        prisma.$queryRaw = jest.fn().mockResolvedValue([
          { status: 'HELD_IN_ESCROW', n: BigInt(4), net: new Prisma.Decimal('714.2') },
          { status: 'RELEASED_TO_SELLER', n: BigInt(3), net: '725.20' },
          { status: 'DISPUTED', n: 1, net: '179.80' },
          { status: 'AWAITING_QR', n: 2, net: '300' }, // nunca entra (y la consulta ya filtra paidAt)
        ]);

        const res: any = await service.getSales('ownerUser', { page: 2 });

        expect(res.summary).toEqual({
          currency: 'BOB',
          inEscrow: '714.20',
          processingPayout: '0.00',
          released: '725.20',
          disputed: '179.80',
          refunded: '0.00',
          counts: { inEscrow: 4, processingPayout: 0, released: 3, disputed: 1, refunded: 0, total: 8 },
        });
        const summaryOnly: any = await service.getSalesSummary('ownerUser');
        expect(summaryOnly.inEscrow).toBe('714.20');
      });

      it('permite listar ventas de una tienda pausada y bloquea el informe de totales', async () => {
        prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', deletedAt: null, plan: { ...PLAN_5.plan, canSell: false } });
        prisma.subscriptionPlan.findFirst.mockResolvedValue({ ...PLAN_5.plan, canSell: false });
        await expect(service.getSalesSummary('ownerUser')).rejects.toMatchObject({ status: 403, response: { code: 'STORE_PAUSED' } });
        await expect(service.getSales('ownerUser', {})).resolves.toMatchObject({ data: expect.any(Array), summary: null });
      });

      it('si el resumen falla, el listado sale igual con summary null', async () => {
        prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', deletedAt: null });
        prisma.$queryRaw = jest.fn().mockRejectedValue(new Error('db caída'));
        const res: any = await service.getSales('ownerUser', {});
        expect(res.summary).toBeNull();
        expect(res.data).toHaveLength(2);
      });
    });
  });

  describe('cancelPaymentIntent (BK3: anular un QR de compra, destacado o plan)', () => {
    it('la tienda anula el QR de su destacado: libera el cupo con releaseUnpaid(CANCELLED)', async () => {
      prisma.paymentIntent.findUnique
        .mockResolvedValueOnce({ id: 'pi9', purpose: 'FEATURED', status: 'AWAITING_PAYMENT', buyer: null, seller: { userId: 'sellerUser' } })
        .mockResolvedValueOnce({ id: 'pi9', purpose: 'FEATURED', status: 'CANCELLED' });
      intents.releaseUnpaid.mockResolvedValue(true);
      const res: any = await service.cancelPaymentIntent('pi9', 'sellerUser');
      expect(intents.releaseUnpaid).toHaveBeenCalledWith('pi9', 'CANCELLED');
      expect(res.paymentIntent.status).toBe('CANCELLED');
    });

    it('nadie más que el dueño puede anularlo', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue({ id: 'pi9', purpose: 'SUBSCRIPTION', status: 'AWAITING_PAYMENT', buyer: null, seller: { userId: 'sellerUser' } });
      await expect(service.cancelPaymentIntent('pi9', 'otro')).rejects.toBeInstanceOf(ForbiddenException);
      expect(intents.releaseUnpaid).not.toHaveBeenCalled();
    });

    it('un QR ya pagado no se anula', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue({ id: 'pi1', purpose: 'CHECKOUT', status: 'PAID', buyer: { userId: 'buyerUser' }, seller: null });
      await expect(service.cancelPaymentIntent('pi1', 'buyerUser')).rejects.toThrow('Este QR ya se pagó: no se puede anular');
    });

    it('si el pago entra mientras se anula, avisa y no cambia nada', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue({ id: 'pi1', purpose: 'CHECKOUT', status: 'AWAITING_PAYMENT', buyer: { userId: 'buyerUser' }, seller: null });
      intents.releaseUnpaid.mockResolvedValue(false);
      await expect(service.cancelPaymentIntent('pi1', 'buyerUser')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('webhook QR_PAYMENT_COMPLETED de un checkout', () => {
    beforeEach(() => {
      prisma.paymentIntent.findUnique
        .mockResolvedValueOnce({ id: 'pi1', status: 'AWAITING_PAYMENT', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225'), buyerId: 'b1' })
        .mockResolvedValueOnce(paidIntent());
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 2 });
    });

    it('pasa el intent a PAID y TODAS sus órdenes a HELD_IN_ESCROW en una sola transacción', async () => {
      await service.handleWebhook(webhook());

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith({
        where: { id: 'pi1', status: 'AWAITING_PAYMENT' },
        data: expect.objectContaining({ status: 'PAID', providerRef: 'BNB-1' }),
      });
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { paymentIntentId: 'pi1', paymentStatus: PaymentStatus.AWAITING_QR },
        data: { paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      });
    });

    it('descuenta el stock reservado e invalida ambos detalles después del commit', async () => {
      prisma.$transaction.mockImplementationOnce(async (callback: any) => {
        const result = await callback(prisma);
        expect(deleteDetail).not.toHaveBeenCalled();
        return result;
      });
      await service.handleWebhook(webhook());
      expect(deleteDetail.mock.calls).toEqual([['/products/p1'], ['/products/p2']]);
      expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { stockReserved: { decrement: 2 } } });
      expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: 'p2' }, data: { stockReserved: { decrement: 1 } } });
    });

    it('genera un PIN cifrado de 6 dígitos por envío', async () => {
      await service.handleWebhook(webhook());
      const calls = prisma.shipment.update.mock.calls.map((c: any) => c[0]);
      expect(calls.map((c: any) => c.where.id)).toEqual(['sh1', 'sh2']);
      for (const c of calls) expect(decrypt(c.data.deliveryCodeEnc)).toMatch(/^\d{6}$/);
    });

    it('registra PAYMENT_RECEIVED por el total y DELIVERY_FEE_COLLECTED por envío (envío + recargo)', async () => {
      await service.handleWebhook(webhook());
      const logs = prisma.paymentLog.create.mock.calls.map((c: any) => c[0].data);
      const received = logs.find((l: any) => l.eventType === 'PAYMENT_RECEIVED');
      expect(received).toEqual(expect.objectContaining({ paymentIntentId: 'pi1', amount: new Prisma.Decimal('225'), idempotencyKey: 'BNB-1' }));
      const fees = logs.filter((l: any) => l.eventType === 'DELIVERY_FEE_COLLECTED');
      expect(fees.map((f: any) => [f.shipmentId, f.amount.toString(), f.idempotencyKey])).toEqual([
        ['sh1', '15', 'delivery-fee-sh1'],
        ['sh2', '50', 'delivery-fee-sh2'],
      ]);
    });

    it('marca los chats como venta concluida y notifica a cada tienda y al comprador', async () => {
      await service.handleWebhook(webhook());
      expect(chat.markSaleConcluded).toHaveBeenCalledWith('b1', 's1', 'p1', 'o1');
      expect(chat.markSaleConcluded).toHaveBeenCalledWith('b1', 's2', 'p2', 'o2');
      const users = notifications.createNotification.mock.calls.map((c: any) => c[0]);
      expect(users).toEqual(expect.arrayContaining(['sellerUser1', 'sellerUser2', 'buyerUser']));
    });

    it('si alguna orden cambió (no se movieron todas) aborta todo: ninguna queda pagada a medias', async () => {
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 }); // solo 1 de 2
      await service.handleWebhook(webhook());
      // La transacción lanzó: no hubo notificaciones ni chat
      expect(notifications.createNotification).not.toHaveBeenCalled();
      expect(chat.markSaleConcluded).not.toHaveBeenCalled();
    });

    it('pedido con delivery prioritario: la tienda recibe el aviso de "Pedido prioritario"', async () => {
      const intent = paidIntent();
      (intent.orders[0] as any).shipment = { deliveryType: 'PRIORITY' };
      (intent.orders[1] as any).shipment = { deliveryType: 'STANDARD' };
      prisma.paymentIntent.findUnique.mockReset();
      prisma.paymentIntent.findUnique
        .mockResolvedValueOnce({ id: 'pi1', status: 'AWAITING_PAYMENT', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225'), buyerId: 'b1' })
        .mockResolvedValueOnce(intent);

      await service.handleWebhook(webhook());

      const calls = notifications.createNotification.mock.calls;
      const s1 = calls.find((c: any) => c[0] === 'sellerUser1');
      const s2 = calls.find((c: any) => c[0] === 'sellerUser2');
      expect(s1[1]).toBe('Pedido prioritario pagado');
      expect(s1[2]).toContain('PRIORITARIO');
      expect(s2[1]).toBe('Nuevo pedido pagado');
    });

    it('la tarifa prioritaria cobrada se registra como DELIVERY_FEE_COLLECTED de su envío (no va al vendedor)', async () => {
      const intent: any = paidIntent();
      intent.shipments = [{ id: 'sh1', deliveryType: 'PRIORITY', deliveryFee: new Prisma.Decimal('25'), intercityFee: new Prisma.Decimal('0') }];
      prisma.paymentIntent.findUnique.mockReset();
      prisma.paymentIntent.findUnique
        .mockResolvedValueOnce({ id: 'pi1', status: 'AWAITING_PAYMENT', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225'), buyerId: 'b1' })
        .mockResolvedValueOnce(intent);

      await service.handleWebhook(webhook());

      const fees = prisma.paymentLog.create.mock.calls.map((c: any) => c[0].data).filter((l: any) => l.eventType === 'DELIVERY_FEE_COLLECTED');
      expect(fees.map((f: any) => [f.shipmentId, f.amount.toString()])).toEqual([['sh1', '25']]);
    });

    it('un fallo del chat no revierte el pago ni corta las notificaciones', async () => {
      chat.markSaleConcluded.mockRejectedValue(new Error('chat caído'));
      await service.handleWebhook(webhook());
      expect(notifications.createNotification).toHaveBeenCalled();
    });
  });

  describe('webhook: validaciones e idempotencia', () => {
    it('ignora un monto que no coincide con el total del QR', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue({ id: 'pi1', status: 'AWAITING_PAYMENT', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225') });
      await service.handleWebhook(webhook({ amount: 200 }));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('ignora un intent ya pagado (webhook duplicado)', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue({ id: 'pi1', status: 'PAID', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225') });
      await service.handleWebhook(webhook());
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(payments.createRefund).not.toHaveBeenCalled();
    });

    it('webhook concurrente: si otro proceso ya reclamó el intent no hace nada más', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue({ id: 'pi1', status: 'AWAITING_PAYMENT', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225') });
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 0 });
      await service.handleWebhook(webhook());
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('ignora transacciones desconocidas', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue(null);
      await service.handleWebhook(webhook({ transactionId: 'desconocido' }));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('un intent de destacado (FEATURED) se deriva al módulo de destacados', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValue({ id: 'pi9', status: 'AWAITING_PAYMENT', purpose: 'FEATURED', totalAmount: new Prisma.Decimal('70') });
      await service.handleWebhook(webhook({ transactionId: 'pi9', amount: 70 }));
      expect(featured.handlePaid).toHaveBeenCalledWith('pi9', expect.objectContaining({ transactionId: 'pi9' }));
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('webhook: pago tardío fuera del plazo de recuperación', () => {
    const threeDaysAgo = () => new Date(Date.now() - 72 * 60 * 60 * 1000);
    beforeEach(() => {
      prisma.paymentIntent.findUnique.mockResolvedValue({
        id: 'pi1', status: 'EXPIRED', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225'), buyerId: 'b1', sellerId: null, qrExpiresAt: threeDaysAgo(),
      });
      prisma.buyerProfile.findUnique.mockResolvedValue({ userId: 'buyerUser' });
    });

    it('devuelve el dinero automáticamente contra el intent y no reactiva las órdenes', async () => {
      await service.handleWebhook(webhook());
      expect(payments.createRefund).toHaveBeenCalledWith('pi1', 225, expect.any(String), expect.stringContaining('refund-late-payment-pi1'));
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'LATE_PAYMENT_REFUNDED', paymentIntentId: 'pi1' }) });
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
      expect(notifications.createNotification).toHaveBeenCalledWith('buyerUser', 'Pago devuelto', expect.any(String), 'PAYMENT', '/orders');
    });

    it('si la devolución falla deja registro para soporte', async () => {
      payments.createRefund.mockRejectedValue(new Error('gateway'));
      await service.handleWebhook(webhook());
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'LATE_PAYMENT_REFUND_FAILED' }) });
    });

    it('es idempotente: un webhook repetido no reembolsa dos veces', async () => {
      prisma.paymentLog.findUnique.mockResolvedValue({ id: 'ya' });
      await service.handleWebhook(webhook());
      expect(payments.createRefund).not.toHaveBeenCalled();
    });
  });

  describe('webhook: pago tardío dentro del plazo (recupera la compra)', () => {
    const expired = (over: any = {}) => ({
      id: 'pi1', status: 'EXPIRED', purpose: 'CHECKOUT', totalAmount: new Prisma.Decimal('225'), buyerId: 'b1', sellerId: null,
      qrExpiresAt: new Date(Date.now() - 60 * 60 * 1000), ...over,
    });
    const releasedIntent = () => ({
      ...paidIntent(),
      orders: paidIntent().orders.map((o, i) => ({ ...o, offerId: i === 0 ? 'off1' : null, paymentStatus: 'REFUNDED' })),
    });

    beforeEach(() => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ userId: 'buyerUser' });
      prisma.paymentIntent.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 2 });
      prisma.offer.update.mockResolvedValue({ id: 'off1', unitsSold: 3, salesLimit: 10, status: 'ACTIVE' });
    });

    it('si hay stock, recupera el checkout: intent PAID, órdenes HELD_IN_ESCROW, stock descontado y sin reembolso', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValueOnce(expired()).mockResolvedValueOnce(releasedIntent());

      await service.handleWebhook(webhook());

      expect(prisma.paymentIntent.updateMany).toHaveBeenCalledWith({
        where: { id: 'pi1', status: 'EXPIRED' },
        data: expect.objectContaining({ status: 'PAID', providerRef: 'BNB-1' }),
      });
      expect(prisma.product.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: 'p1', status: 'ACTIVE', deletedAt: null, stockAvailable: { gte: 2 } }),
        data: { stockAvailable: { decrement: 2 } },
      });
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { paymentIntentId: 'pi1', paymentStatus: PaymentStatus.REFUNDED },
        data: { paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      });
      // la oferta vuelve a contar la venta cobrada con descuento
      expect(prisma.offer.update).toHaveBeenCalledWith({ where: { id: 'off1' }, data: { unitsSold: { increment: 2 } } });
      const events = prisma.paymentLog.create.mock.calls.map((c: any) => c[0].data.eventType);
      expect(events).toEqual(expect.arrayContaining(['PAYMENT_RECEIVED', 'DELIVERY_FEE_COLLECTED', 'LATE_PAYMENT_RECOVERED']));
      expect(payments.createRefund).not.toHaveBeenCalled();
      for (const c of prisma.shipment.update.mock.calls) expect(decrypt(c[0].data.deliveryCodeEnc)).toMatch(/^\d{6}$/);
      expect(notifications.createNotification).toHaveBeenCalledWith('buyerUser', 'Compra realizada', expect.stringContaining('Polera en Moda. Recuperamos tu pago'), 'ORDER', '/orders/o1');
    });

    it('si un producto ya no tiene stock no recupera nada y devuelve el dinero', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValueOnce(expired()).mockResolvedValueOnce(releasedIntent());
      prisma.product.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

      await service.handleWebhook(webhook());

      expect(payments.createRefund).toHaveBeenCalledWith('pi1', 225, expect.stringContaining('Jean'), 'refund-late-payment-pi1-BNB-1');
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'LATE_PAYMENT_REFUNDED' }) });
      expect(notifications.createNotification).toHaveBeenCalledWith('buyerUser', 'Pago devuelto', expect.stringContaining('Jean'), 'PAYMENT', '/orders');
    });

    it('un QR CANCELADO por el comprador nunca se recupera: se devuelve', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValueOnce(expired({ status: 'CANCELLED' }));
      await service.handleWebhook(webhook());
      expect(prisma.paymentIntent.updateMany).not.toHaveBeenCalled();
      expect(payments.createRefund).toHaveBeenCalledWith('pi1', 225, expect.stringContaining('cancelado'), expect.any(String));
    });

    it('si el monto no coincide no recupera: devuelve lo que se pagó', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValueOnce(expired());
      await service.handleWebhook(webhook({ amount: 200 }));
      expect(prisma.paymentIntent.updateMany).not.toHaveBeenCalled();
      expect(payments.createRefund).toHaveBeenCalledWith('pi1', 200, expect.any(String), expect.any(String));
    });

    it('carrera con el vencimiento: el QR venció justo entre la lectura y la confirmación → se recupera como pago tardío', async () => {
      prisma.paymentIntent.findUnique
        .mockResolvedValueOnce({ ...expired(), status: 'AWAITING_PAYMENT' }) // lectura del webhook
        .mockResolvedValueOnce(expired()) // relectura tras perder el claim
        .mockResolvedValueOnce(releasedIntent()); // dentro de la recuperación
      prisma.paymentIntent.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });

      await service.handleWebhook(webhook());

      expect(prisma.paymentIntent.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 'pi1', status: 'EXPIRED' },
        data: expect.objectContaining({ status: 'PAID' }),
      });
      expect(payments.createRefund).not.toHaveBeenCalled();
    });

    it('un destacado vencido se deriva a FeaturedService.reviveExpired', async () => {
      prisma.paymentIntent.findUnique.mockResolvedValueOnce(expired({ purpose: 'FEATURED', buyerId: null, sellerId: 's1', totalAmount: new Prisma.Decimal('70') }));
      featured.reviveExpired.mockResolvedValue({ ok: true });
      await service.handleWebhook(webhook({ amount: 70 }));
      expect(featured.reviveExpired).toHaveBeenCalledWith('pi1', expect.objectContaining({ bankReference: 'BNB-1' }));
      expect(payments.createRefund).not.toHaveBeenCalled();
    });
  });

  it('suscripciones: el webhook de un intent SUBSCRIPTION se deriva a SubscriptionsService', async () => {
    prisma.paymentIntent.findUnique.mockResolvedValue({
      id: 'pi1', purpose: 'SUBSCRIPTION', status: 'AWAITING_PAYMENT', totalAmount: new Prisma.Decimal('49'), sellerId: 's1', buyerId: null, qrExpiresAt: new Date(Date.now() + 60000),
    });
    await service.handleWebhook(webhook({ amount: 49 }));
    expect(subscriptions.handlePaid).toHaveBeenCalledWith('pi1', expect.objectContaining({ reference: 'BNB-1' }));
  });

  it('suscripciones: un monto distinto no activa el plan', async () => {
    prisma.paymentIntent.findUnique.mockResolvedValue({
      id: 'pi1', purpose: 'SUBSCRIPTION', status: 'AWAITING_PAYMENT', totalAmount: new Prisma.Decimal('49'), sellerId: 's1', buyerId: null, qrExpiresAt: new Date(Date.now() + 60000),
    });
    await service.handleWebhook(webhook({ amount: 4.9 }));
    expect(subscriptions.handlePaid).not.toHaveBeenCalled();
  });

  describe('webhook de payout', () => {
    it('PAYOUT_ACCEPTED → RELEASED_TO_SELLER y notificación al vendedor', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', totalAmount: new Prisma.Decimal('100'), product: { seller: { userId: 'sellerUser1' } } });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.paymentLog.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ amount: new Prisma.Decimal('95') });

      await service.handleWebhook({ eventType: 'PAYOUT_ACCEPTED', status: 'EXITO', transactionId: 'payout-ORD-1', bankReference: 'b1', amount: 95 });

      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'ORD-1', paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
        data: { paymentStatus: PaymentStatus.RELEASED_TO_SELLER },
      });
      expect(notifications.createNotification).toHaveBeenCalledWith('sellerUser1', 'Fondos liberados', expect.any(String), 'PAYMENT');
      // Venta concretada: cuenta para el beneficio "1 destacado cada N ventas"
      expect(featuredCredits.onSaleCompleted).toHaveBeenCalledWith('ORD-1');
    });

    it('avisa una sola vez del cierre de la venta coordinada cuando el banco confirma el pago', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'ORD-1', fulfillmentMode: 'COORDINATED', sellerDeliveredAt: new Date(), buyerConfirmedAt: new Date(),
        totalAmount: new Prisma.Decimal(100), product: { seller: { userId: 'sellerUser1' } },
      });
      prisma.orderTicket.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 });
      prisma.paymentLog.findFirst.mockResolvedValue(null);
      const accepted = { eventType: 'PAYOUT_ACCEPTED', status: 'EXITO', transactionId: 'payout-ORD-1', bankReference: 'b1', amount: 95 } as const;

      await service.handleWebhook(accepted);
      await service.handleWebhook(accepted);

      expect(notifications.createNotification).toHaveBeenCalledTimes(1);
      expect(notifications.createNotification).toHaveBeenCalledWith(
        'sellerUser1', 'Venta concluida', 'El pago se liberó a tu cuenta bancaria.', 'ORDER', '/orders/ORD-1',
      );
    });

    it('PAYOUT_ACCEPTED duplicado no vuelve a contar la venta para el premio', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', totalAmount: new Prisma.Decimal('100'), product: { seller: { userId: 'sellerUser1' } } });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 0 });
      await service.handleWebhook({ eventType: 'PAYOUT_ACCEPTED', status: 'EXITO', transactionId: 'payout-ORD-1', bankReference: 'b1', amount: 95 });
      expect(featuredCredits.onSaleCompleted).not.toHaveBeenCalled();
    });

    it('si falla el conteo del premio, el payout queda registrado igual', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', totalAmount: new Prisma.Decimal('100'), product: { seller: { userId: 'sellerUser1' } } });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.paymentLog.findFirst.mockResolvedValue({ amount: new Prisma.Decimal('95') });
      featuredCredits.onSaleCompleted.mockRejectedValue(new Error('db'));
      await expect(service.handleWebhook({ eventType: 'PAYOUT_ACCEPTED', status: 'EXITO', transactionId: 'payout-ORD-1', bankReference: 'b1', amount: 95 })).resolves.toBeUndefined();
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'PAYOUT_COMPLETED' }) });
    });

    it('PAYOUT_REJECTED → vuelve a HELD_IN_ESCROW', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', totalAmount: new Prisma.Decimal('100'), product: { seller: { userId: 'sellerUser1' } } });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      await service.handleWebhook({ eventType: 'PAYOUT_REJECTED', status: 'ERROR', transactionId: 'payout-ORD-1', bankReference: 'b1', amount: 95 });
      // Retenida y marcada como fallida (REJECTED): el cron no la reintenta con la misma clave
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'ORD-1', paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
        data: expect.objectContaining({ paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailureCode: 'REJECTED', payoutFailedAt: expect.any(Date) }),
      });
    });

    it('PAYOUT_ACCEPTED tardío (el intento ya se había dado por fallido): libera igual y limpia la falla', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', payoutAttempt: 1, totalAmount: new Prisma.Decimal('100'), product: { seller: { userId: 'sellerUser1' } } });
      prisma.orderTicket.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
      prisma.paymentLog.findFirst.mockResolvedValue({ amount: new Prisma.Decimal('95') });
      await service.handleWebhook({ eventType: 'PAYOUT_ACCEPTED', status: 'EXITO', transactionId: 'payout-ORD-1', bankReference: 'b1', amount: 95 });
      expect(prisma.orderTicket.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 'ORD-1', paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: { not: null } },
        data: { paymentStatus: PaymentStatus.RELEASED_TO_SELLER, payoutFailedAt: null, payoutFailureCode: null, payoutFailureReason: null },
      });
      expect(prisma.paymentLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: 'PAYOUT_COMPLETED' }) });
    });

    it('PAYOUT_REJECTED de un intento anterior se ignora (no pisa el intento en curso)', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', payoutAttempt: 2, totalAmount: new Prisma.Decimal('100'), product: { seller: { userId: 'sellerUser1' } } });
      await service.handleWebhook({ eventType: 'PAYOUT_REJECTED', status: 'ERROR', transactionId: 'payout-ORD-1', bankReference: 'b1', amount: 95 });
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });

    it('lee la clave con reintento (payout-<id>-r2)', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'ORD-1', payoutAttempt: 2, totalAmount: new Prisma.Decimal('100'), product: { seller: { userId: 'sellerUser1' } } });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      await service.handleWebhook({ eventType: 'PAYOUT_REJECTED', status: 'ERROR', transactionId: 'payout-ORD-1-r2', bankReference: 'b1', amount: 95 });
      expect(prisma.orderTicket.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'ORD-1' } }));
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ payoutFailureCode: 'REJECTED' }) }));
    });
  });

  describe('markReady (la tienda prepara el pedido)', () => {
    const order = { id: 'o1', shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW', product: { sellerId: 's1' }, shipment: { isIntercity: false } };

    it('el dueño la marca lista; si era la última del envío, el envío entra al pool', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order);
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1' });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.count.mockResolvedValue(0);
      prisma.shipment.updateMany.mockResolvedValue({ count: 1 });

      const res = await service.markReady('o1', 'ownerUser');

      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', deliveryStatus: 'AWAITING_STORE', paymentStatus: 'HELD_IN_ESCROW' },
        data: expect.objectContaining({ deliveryStatus: 'READY_FOR_PICKUP', readyById: 'ownerUser' }),
      });
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 'sh1', status: 'AWAITING_STORE' },
        data: { status: 'READY_FOR_PICKUP' },
      });
      expect(res.shipmentReadyForPickup).toBe(true);
    });

    it('prioritario listo: se despacha solo a una moto en turno (la tienda no espera a que alguien lo tome)', async () => {
      const dispatch = jest.fn().mockResolvedValue({ assigned: true, riderId: 'm1', distanceM: 300 });
      (service as any).priorityDispatch = { dispatch };
      prisma.orderTicket.findUnique.mockResolvedValue({ ...order, shipment: { isIntercity: false, deliveryType: 'PRIORITY' } });
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1' });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.count.mockResolvedValue(0);
      prisma.shipment.updateMany.mockResolvedValue({ count: 1 });

      const res = await service.markReady('o1', 'ownerUser');

      expect(dispatch).toHaveBeenCalledWith('sh1');
      expect(res.message).toContain('Una moto ya va en camino');
    });

    it('estándar listo: no se despacha, sale en el próximo turno de recojo', async () => {
      const dispatch = jest.fn();
      (service as any).priorityDispatch = { dispatch };
      prisma.orderTicket.findUnique.mockResolvedValue({ ...order, shipment: { isIntercity: false, deliveryType: 'STANDARD' } });
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1' });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.count.mockResolvedValue(0);
      prisma.shipment.updateMany.mockResolvedValue({ count: 1 });
      const res = await service.markReady('o1', 'ownerUser');
      expect(dispatch).not.toHaveBeenCalled();
      expect(res.message).toContain('próximo turno de recojo');
    });

    it('estándar listo después de los recojos de hoy: la fecha estimada pasa a mañana (BT5) y no hay texto técnico (BT3)', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-11-05T21:54:00.000Z')); // jueves 17:54 en Bolivia
      try {
        (service as any).priorityDispatch = { dispatch: jest.fn() };
        prisma.orderTicket.findUnique.mockResolvedValue({ ...order, shipment: { isIntercity: false, deliveryType: 'STANDARD' } });
        prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', pickupZoneId: 'z-cen' });
        prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.orderTicket.count.mockResolvedValue(0);
        prisma.shipment.updateMany.mockResolvedValue({ count: 1 });
        prisma.shipment.findUnique.mockResolvedValue({ originZone: 'LA_PAZ:la paz el alto', destZone: 'LA_PAZ:la paz el alto', dropoffZoneId: 'z-sop', receptionFrom: null, receptionTo: null, isIntercity: false, estimatedDays: 0 });
        const t = (id: string, type: string, startTime: string, endTime: string) => ({ id, type, area: 'LA_PAZ:la paz el alto', zoneId: null, weekdays: [1, 2, 3, 4, 5, 6], startTime, endTime, lastGeneratedOn: null });
        prisma.deliveryShift.findMany.mockResolvedValue([t('rec', 'PICKUP', '11:00', '13:00'), t('ent', 'DELIVERY', '14:00', '19:00')]);

        const res = await service.markReady('o1', 'ownerUser');

        expect(prisma.shipment.update).toHaveBeenCalledWith({ where: { id: 'sh1' }, data: { estimatedDispatchDate: new Date('2026-11-06T00:00:00.000Z') } });
        expect(res.message).toBe('Orden lista. Se recogerá en el próximo turno de recojo de tu zona (mañana 11:00). Pega la etiqueta QR al paquete.');
      } finally {
        jest.useRealTimers();
      }
    });

    it('si otras tiendas del envío no están listas, el envío espera', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order);
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1' });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.count.mockResolvedValue(1);

      const res = await service.markReady('o1', 'ownerUser');

      expect(prisma.shipment.updateMany).not.toHaveBeenCalled();
      expect(res.shipmentReadyForPickup).toBe(false);
    });

    it('un encargado sin canPrepareOrders no puede', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order);
      prisma.storeStaff.findUnique.mockResolvedValue({ userId: 'staff1', sellerId: 's1', isActive: true, canPrepareOrders: false, seller: {} });
      await expect(service.markReady('o1', 'staff1')).rejects.toThrow('No tienes permiso para preparar pedidos');
    });

    it('un encargado con canPrepareOrders sí puede', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order);
      prisma.storeStaff.findUnique.mockResolvedValue({ userId: 'staff1', sellerId: 's1', isActive: true, canPrepareOrders: true, seller: {} });
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.orderTicket.count.mockResolvedValue(1);
      await expect(service.markReady('o1', 'staff1')).resolves.toEqual(expect.objectContaining({ shipmentReadyForPickup: false }));
    });

    it('otra tienda no puede tocar la orden', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order);
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'otra' });
      await expect(service.markReady('o1', 'x')).rejects.toThrow(ForbiddenException);
    });

    it('no se prepara una orden sin pagar o en disputa', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ ...order, paymentStatus: 'DISPUTED' });
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1' });
      await expect(service.markReady('o1', 'ownerUser')).rejects.toThrow('La orden no está pagada o está en disputa');
    });
  });

  describe('PIN de entrega', () => {
    it('solo el comprador lo ve, descifrado', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'o1', shipmentId: 'sh1', buyer: { userId: 'buyerUser' }, shipment: { status: 'IN_TRANSIT', deliveryCodeEnc: encryptDeterministic('123456') },
      });
      await expect(service.getDeliveryCode('o1', 'buyerUser')).resolves.toEqual({ shipmentId: 'sh1', code: '123456', status: 'IN_TRANSIT' });
      await expect(service.getDeliveryCode('o1', 'otro')).rejects.toThrow(ForbiddenException);
    });

    it('antes del pago no hay PIN', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'o1', buyer: { userId: 'buyerUser' }, shipment: { deliveryCodeEnc: null } });
      await expect(service.getDeliveryCode('o1', 'buyerUser')).rejects.toThrow(BadRequestException);
    });

    it('generateDeliveryCode siempre da 6 dígitos', () => {
      for (let i = 0; i < 200; i++) expect(generateDeliveryCode()).toMatch(/^\d{6}$/);
    });
  });

  describe('cancelUnpaidOrder (QR único)', () => {
    it('cancela todo el checkout liberando el intent', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'o1', paymentIntentId: 'pi1', buyer: { userId: 'buyerUser' } });
      intents.releaseUnpaid.mockResolvedValue(true);
      prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1' }, { id: 'o2' }]);

      const res = await service.cancelUnpaidOrder('o1', 'buyerUser');

      expect(intents.releaseUnpaid).toHaveBeenCalledWith('pi1', 'CANCELLED');
      expect(res).toHaveLength(2);
    });

    it('no cancela si ya se pagó', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'o1', paymentIntentId: 'pi1', buyer: { userId: 'buyerUser' } });
      intents.releaseUnpaid.mockResolvedValue(false);
      await expect(service.cancelUnpaidOrder('o1', 'buyerUser')).rejects.toThrow('Solo se pueden cancelar órdenes que aún no fueron pagadas');
    });

    it('no permite cancelar órdenes ajenas', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'o1', paymentIntentId: 'pi1', buyer: { userId: 'buyerUser' } });
      await expect(service.cancelUnpaidOrder('o1', 'otro')).rejects.toThrow(BadRequestException);
      expect(intents.releaseUnpaid).not.toHaveBeenCalled();
    });
  });

  describe('confirmReceipt', () => {
    it('adelanta el plazo para que el cron libere el pago', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'o1', paymentStatus: 'HELD_IN_ESCROW', deliveryStatus: 'DELIVERED', buyer: { userId: 'buyerUser' }, product: { seller: { userId: 'sellerUser' } },
      });
      prisma.orderTicket.update.mockResolvedValue({ id: 'o1' });
      await service.confirmReceipt('o1', 'buyerUser');
      const data = prisma.orderTicket.update.mock.calls[0][0].data;
      expect(data.confirmationDeadline.getTime()).toBeLessThan(Date.now());
    });

    it('no se confirma antes de la entrega', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'o1', paymentStatus: 'HELD_IN_ESCROW', deliveryStatus: 'IN_TRANSIT', buyer: { userId: 'buyerUser' }, product: { seller: { userId: 's' } },
      });
      await expect(service.confirmReceipt('o1', 'buyerUser')).rejects.toThrow('No puedes confirmar recepción si la orden no ha sido entregada');
    });
  });

  describe('getOrderById', () => {
    const order = () => ({
      id: 'o1',
      buyer: { userId: 'buyerUser' },
      product: { sellerId: 's1', seller: { userId: 'ownerUser' } },
      shipment: { pickupDelivery: { userId: 'riderUser' }, dropoffDelivery: null },
      paymentIntent: { id: 'pi1', qrCodeUrl: 'data:qr' },
    });

    it('el comprador ve el QR', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      const res: any = await service.getOrderById('o1', 'buyerUser');
      expect(res.paymentIntent.qrCodeUrl).toBe('data:qr');
    });

    it('el repartidor asignado ve la orden sin el QR', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      const res: any = await service.getOrderById('o1', 'riderUser');
      expect(res.paymentIntent.qrCodeUrl).toBeUndefined();
    });

    it('un tercero no la ve', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      await expect(service.getOrderById('o1', 'intruso')).rejects.toThrow('No tienes permisos para ver esta orden');
    });
  });
});
