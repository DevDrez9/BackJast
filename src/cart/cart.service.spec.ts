import { Test, TestingModule } from '@nestjs/testing';
import { CartService } from './cart.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OffersService } from '../offers/offers.service';
import { ChatService } from '../chat/chat.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProductStatus } from '@prisma/client';
import { CheckoutService } from '../orders/checkout.service';

describe('CartService', () => {
  const originalDelivery = process.env.DELIVERY_ENABLED;
  beforeAll(() => { process.env.DELIVERY_ENABLED = 'true'; });
  afterAll(() => {
    if (originalDelivery === undefined) delete process.env.DELIVERY_ENABLED;
    else process.env.DELIVERY_ENABLED = originalDelivery;
  });
  let service: CartService;
  let prisma: any;
  let payments: any;
  let notifications: any;
  let offers: any;
  let chat: any;
  let checkout: any;

  beforeEach(async () => {
    prisma = {
      buyerProfile: { findUnique: jest.fn() },
      cart: { findUnique: jest.fn(), create: jest.fn() },
      product: { findUnique: jest.fn(), updateMany: jest.fn() },
      cartItem: { update: jest.fn(), create: jest.fn(), delete: jest.fn(), deleteMany: jest.fn() },
      orderTicket: { count: jest.fn(), create: jest.fn() },
      offer: { findUnique: jest.fn() },
      $transaction: jest.fn().mockImplementation(async (cb) => cb(prisma))
    };
    payments = { generateQr: jest.fn() };
    chat = { linkOrderToSession: jest.fn().mockResolvedValue(undefined) };
    notifications = { createNotification: jest.fn() };
    offers = {
      getActiveOfferForProduct: jest.fn().mockResolvedValue(null),
      computeEffectivePrice: jest.fn(),
      applyOfferSale: jest.fn()
    };

    checkout = { checkout: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CartService,
        { provide: CheckoutService, useValue: checkout },
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentsService, useValue: payments },
        { provide: NotificationsService, useValue: notifications },
        { provide: OffersService, useValue: offers },
        { provide: ChatService, useValue: chat },
      ],
    }).compile();

    service = module.get<CartService>(CartService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('addItem', () => {
    it('should throw if product has insufficient stock', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [] });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1',
        status: ProductStatus.ACTIVE,
        stockAvailable: 2
      });

      await expect(service.addItem('user1', 'prod1', 5)).rejects.toThrow(BadRequestException);
    });

    it('should create new cart item', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [] });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1',
        status: ProductStatus.ACTIVE,
        stockAvailable: 10
      });
      prisma.cartItem.create.mockResolvedValue({ id: 'item1' });

      await service.addItem('user1', 'prod1', 2);
      expect(prisma.cartItem.create).toHaveBeenCalledWith({
        data: { cartId: 'cart1', productId: 'prod1', quantity: 2, size: null }
      });
    });
  });

  describe('checkout (todo el carrito con un solo QR)', () => {
    const cart = {
      id: 'cart1',
      buyerId: 'buyer1',
      items: [
        { id: 'i1', productId: 'p1', quantity: 2 },
        { id: 'i2', productId: 'p2', quantity: 1 },
      ],
    };

    it('bloquea la cotización y el checkout de un carrito de marketplace con el interruptor apagado', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.cart.findUnique.mockResolvedValue(cart);
      const common = new CheckoutService(prisma, {} as never, offers, {} as never, notifications, chat, {} as never);
      checkout.checkout.mockImplementation(common.checkout.bind(common));
      checkout.quote = common.quote.bind(common);
      for (const action of [service.checkout.bind(service), service.quote.bind(service)]) {
        await expect(action('user1', undefined)).rejects.toMatchObject({ status: 400, response: { code: 'MARKETPLACE_CHAT_ONLY' } });
      }
      expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
    });

    it('rechaza un carrito vacío sin llamar al checkout', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [] });

      await expect(service.checkout('user1', 'addr1')).rejects.toThrow('El carrito está vacío');
      expect(checkout.checkout).not.toHaveBeenCalled();
    });

    it('manda todos los ítems al checkout único con la dirección y vacía el carrito', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.cart.findUnique.mockResolvedValue(cart);
      checkout.checkout.mockResolvedValue({ paymentIntent: { id: 'pi1' }, orders: [{ id: 'o1' }, { id: 'o2' }] });

      const res: any = await service.checkout('user1', 'addr1');

      expect(checkout.checkout).toHaveBeenCalledWith('user1', [
        { productId: 'p1', quantity: 2 },
        { productId: 'p2', quantity: 1 },
      ], 'addr1', undefined, {});
      // Se borran los ítems comprados (por id: un producto puede estar en varias tallas)
      expect(prisma.cartItem.deleteMany).toHaveBeenCalledWith({ where: { cartId: 'cart1', id: { in: ['i1', 'i2'] } } });
      expect(res.paymentIntent.id).toBe('pi1');
      expect(res.message).toBe('Checkout exitoso');
    });

    it('si el checkout falla (todo o nada) el carrito queda intacto', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.cart.findUnique.mockResolvedValue(cart);
      checkout.checkout.mockRejectedValue(new BadRequestException('Stock insuficiente para "X"'));

      await expect(service.checkout('user1', 'addr1')).rejects.toThrow('Stock insuficiente');
      expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
    });

    it('un fallo al vaciar el carrito no invalida el checkout ya creado', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.cart.findUnique.mockResolvedValue(cart);
      checkout.checkout.mockResolvedValue({ paymentIntent: { id: 'pi1' } });
      prisma.cartItem.deleteMany.mockRejectedValue(new Error('db'));

      await expect(service.checkout('user1', 'addr1')).resolves.toEqual(expect.objectContaining({ message: 'Checkout exitoso' }));
    });
  });

  describe('addItem: reglas', () => {
    beforeEach(() => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
    });

    it('valida el stock contra la cantidad acumulada en el carrito', async () => {
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [{ id: 'item1', productId: 'prod1', quantity: 4 }] });
      prisma.product.findUnique.mockResolvedValue({ id: 'prod1', status: ProductStatus.ACTIVE, stockAvailable: 5, seller: { userId: 'otro' } });

      await expect(service.addItem('user1', 'prod1', 2)).rejects.toThrow('Stock insuficiente');
      expect(prisma.cartItem.update).not.toHaveBeenCalled();
    });

    it('suma a la cantidad existente cuando hay stock', async () => {
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [{ id: 'item1', productId: 'prod1', quantity: 2 }] });
      prisma.product.findUnique.mockResolvedValue({ id: 'prod1', status: ProductStatus.ACTIVE, stockAvailable: 5, seller: { userId: 'otro' } });

      await service.addItem('user1', 'prod1', 3);
      expect(prisma.cartItem.update).toHaveBeenCalledWith({ where: { id: 'item1' }, data: { quantity: 5 } });
    });

    it('tallas: exige talla, y la misma prenda en otra talla es otro ítem (el stock suma ambas)', async () => {
      const polera = { id: 'prod1', title: 'Polera', status: ProductStatus.ACTIVE, stockAvailable: 5, seller: { userId: 'otro' }, measurements: { sizes: { S: {}, M: {} } } };
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [{ id: 'item1', productId: 'prod1', quantity: 3, size: 'S' }] });
      prisma.product.findUnique.mockResolvedValue(polera);

      await expect(service.addItem('user1', 'prod1', 1)).rejects.toThrow('Elige una talla');
      await expect(service.addItem('user1', 'prod1', 3, 'M')).rejects.toThrow('Stock insuficiente');

      await service.addItem('user1', 'prod1', 2, 'm');
      expect(prisma.cartItem.create).toHaveBeenCalledWith({ data: { cartId: 'cart1', productId: 'prod1', quantity: 2, size: 'M' } });

      await service.addItem('user1', 'prod1', 1, 'S');
      expect(prisma.cartItem.update).toHaveBeenCalledWith({ where: { id: 'item1' }, data: { quantity: 4 } });
    });

    it('no permite agregar un producto propio', async () => {
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [] });
      prisma.product.findUnique.mockResolvedValue({ id: 'prod1', status: ProductStatus.ACTIVE, stockAvailable: 5, seller: { userId: 'user1' } });

      await expect(service.addItem('user1', 'prod1', 1)).rejects.toThrow('No puedes comprar tu propio producto');
    });
  });

  describe('updateItemQuantity y quote', () => {
    beforeEach(() => prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' }));

    it('reemplaza la cantidad validando el stock del producto en todo el carrito', async () => {
      const product = { id: 'prod1', status: ProductStatus.ACTIVE, stockAvailable: 5, deletedAt: null };
      prisma.cart.findUnique.mockResolvedValue({
        id: 'cart1',
        items: [
          { id: 'item1', productId: 'prod1', quantity: 1, size: 'S', product },
          { id: 'item2', productId: 'prod1', quantity: 2, size: 'M', product },
        ],
      });
      await expect(service.updateItemQuantity('user1', 'item1', 4)).rejects.toThrow('Stock insuficiente');
      await service.updateItemQuantity('user1', 'item1', 3);
      expect(prisma.cartItem.update).toHaveBeenCalledWith({ where: { id: 'item1' }, data: { quantity: 3 } });
      await expect(service.updateItemQuantity('user1', 'nope', 1)).rejects.toThrow(NotFoundException);
    });

    it('quote manda los ítems con su talla a la cotización', async () => {
      checkout.quote = jest.fn().mockResolvedValue({ canCheckout: true });
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [{ id: 'i1', productId: 'p1', quantity: 2, size: 'M' }] });
      await service.quote('user1', 'addr1');
      expect(checkout.quote).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 2, size: 'M' }], 'addr1', undefined, {});
    });

    it('quote y checkout pasan el tipo de delivery elegido (prioritario)', async () => {
      checkout.quote = jest.fn().mockResolvedValue({ canCheckout: true });
      checkout.checkout.mockResolvedValue({ paymentIntent: { id: 'pi1' }, orders: [] });
      prisma.cartItem.deleteMany = jest.fn().mockResolvedValue({ count: 1 });
      prisma.cart.findUnique.mockResolvedValue({ id: 'cart1', items: [{ id: 'i1', productId: 'p1', quantity: 1, size: null }] });
      await service.quote('user1', 'addr1', 'PRIORITY' as any);
      expect(checkout.quote).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 1, size: null }], 'addr1', 'PRIORITY', {});
      await service.checkout('user1', 'addr1', 'PRIORITY' as any);
      expect(checkout.checkout).toHaveBeenCalledWith('user1', [{ productId: 'p1', quantity: 1, size: null }], 'addr1', 'PRIORITY', {});
    });
  });
});
