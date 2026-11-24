import { Prisma } from '@prisma/client';
import { CartService } from '../cart/cart.service';
import { CheckoutService } from '../orders/checkout.service';
import { OrdersService } from '../orders/orders.service';
import { ProductsService } from '../products/products.service';

it('carrito, Comprar ahora y ficha pública conservan el precio normal fuera del live', async () => {
  const product = {
    id: 'product', sellerId: 'store', status: 'ACTIVE', deletedAt: null,
    price: new Prisma.Decimal(100), stockAvailable: 0, stockReserved: 2,
    seller: { id: 'store', followersCount: 60 }, offers: [],
  };
  const prisma = {
    sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'store' }) },
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    product: { findUnique: jest.fn().mockResolvedValue(product) },
    liveProduct: { findFirst: jest.fn().mockResolvedValue({ livePrice: 50, live: { status: 'LIVE', sellerId: product.sellerId } }) },
    review: { groupBy: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null), aggregate: jest.fn().mockResolvedValue({ _min: { salesLimitPerPeriod: null } }) },
  };
  const offers = { getActiveOfferForProduct: jest.fn().mockResolvedValue(null) };
  const checkout = new CheckoutService(prisma as never, {} as never, offers as never, {} as never, {} as never, {} as never, {} as never);
  type QuoteItem = { productId: string; quantity: number; liveId?: string | null };
  type Line = QuoteItem & { product: typeof product; unitPrice: Prisma.Decimal };
  const priceItem = (checkout as unknown as { priceItem: (item: Line) => Promise<void> }).priceItem.bind(checkout);
  const prices: string[] = [];
  jest.spyOn(checkout, 'quote').mockImplementation(async (_userId, items) => {
    for (const item of items) {
      const line = { ...item, product, unitPrice: new Prisma.Decimal(0) };
      await priceItem(line);
      prices.push(line.unitPrice.toString());
    }
    return {} as never;
  });
  const cart = new CartService(prisma as never, {} as never, {} as never, offers as never, {} as never, checkout);
  jest.spyOn(cart, 'getCart').mockResolvedValue({ items: [{ productId: 'product', quantity: 1, liveId: 'live' }] } as never);
  const orders = new OrdersService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    checkout, {} as never, {} as never, {} as never, {} as never);
  const products = new ProductsService(prisma as never, {} as never, {} as never);
  await cart.quote('buyer', undefined);
  await orders.quoteOrder('buyer', { productId: 'product', quantity: 1 });
  const detail = await products.getProductById('product');
  expect(prices).toEqual(['100', '100']);
  expect(detail.price.toString()).toBe('100');
  expect(detail).toMatchObject({ stockReserved: 2, isReserved: true, seller: { followersCount: 60 } });
  expect(detail.seller).not.toHaveProperty('isFollowing');
  expect(prisma.liveProduct.findFirst).not.toHaveBeenCalled();
  const inLive = { product, productId: 'product', quantity: 1, liveId: 'live', unitPrice: new Prisma.Decimal(0) };
  await priceItem(inLive);
  expect(inLive.unitPrice.toString()).toBe('50');
});

