import { BillingPeriod, SellerSubscriptionStatus } from '@prisma/client';
import { AnalyticsService } from '../analytics/analytics.service';
import { ChatService } from '../chat/chat.service';
import { SaleOffersService } from '../chat/sale-offers.service';
import { FeaturedCreditsService } from '../featured/featured-credits.service';
import { FeaturedService } from '../featured/featured.service';
import { OffersService } from '../offers/offers.service';
import { ProductsService } from '../products/products.service';
import { EarningsService } from '../stores/earnings.service';
import { StoresService } from '../stores/stores.service';
import { assertStoreActive } from './store-availability';

const plan = {
  id: 'fallback',
  code: 'SIN_SUSCRIPCION',
  name: 'Sin suscripcion',
  canSell: false,
  salesLimitPerPeriod: null,
  activeProductsLimit: null,
  options: [{ billingPeriod: BillingPeriod.NONE, commissionPercentage: 5, isActive: true }],
};
const seller = { id: 'store', userId: 'owner', storeName: 'Tienda', deletedAt: null, plan };
const product = { id: 'product', sellerId: seller.id, seller, status: 'ACTIVE', price: 10, deletedAt: null };
const paused = (status: number) => ({ status, response: { code: 'STORE_PAUSED' } });

function setup() {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: seller.id, storeName: seller.storeName }]),
    $transaction: jest.fn(),
    sellerProfile: { findUnique: jest.fn().mockResolvedValue(seller), findFirst: jest.fn().mockResolvedValue(seller) },
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(plan) },
    product: {
      findUnique: jest.fn().mockResolvedValue(product),
      findFirst: jest.fn().mockResolvedValue(product),
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([product]),
      update: jest.fn().mockResolvedValue({ ...product, status: 'PAUSED' }),
    },
    review: { groupBy: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _avg: {}, _count: 0 }) },
    chatSession: { findUnique: jest.fn(), update: jest.fn() },
    orderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
    userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
    staffResponseStat: { upsert: jest.fn() },
    message: { create: jest.fn().mockImplementation(async ({ data }) => data) },
  };
  prisma.$transaction.mockImplementation(async (arg) => Array.isArray(arg) ? Promise.all(arg) : arg(prisma));
  const db = prisma as any;
  const cache = { del: jest.fn().mockResolvedValue(undefined) } as any;
  const search = { enabled: true, search: jest.fn().mockResolvedValue(null), removeProduct: jest.fn() } as any;
  return {
    prisma, db, search,
    products: new ProductsService(db, {} as any, cache, undefined, search),
    stores: new StoresService(db, {} as any, {} as any, cache),
    chat: new ChatService(db),
  };
}

describe('Disponibilidad de una tienda', () => {
  it.each([
    ['mensual activo', SellerSubscriptionStatus.ACTIVE, null],
    ['periodo de gracia', SellerSubscriptionStatus.GRACE, null],
    ['prueba activa', SellerSubscriptionStatus.ACTIVE, 'LAUNCH_TRIAL'],
  ])('permite vender durante %s', async (_name, status, note) => {
    const { prisma, db } = setup();
    prisma.sellerSubscription.findFirst.mockResolvedValue({ status, note, plan, commissionSnapshot: 5 });
    await expect(assertStoreActive(db, seller.id)).resolves.toMatchObject({ canSell: true });
    expect(prisma.sellerSubscription.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { sellerId: seller.id, status: { in: ['ACTIVE', 'GRACE'] } },
    }));
  });

  it('bloquea la tienda con suscripcion vencida y plan SIN_SUSCRIPCION', async () => {
    const { prisma, db } = setup();
    prisma.sellerSubscription.findFirst.mockResolvedValue({ status: SellerSubscriptionStatus.EXPIRED });
    await expect(assertStoreActive(db, seller.id)).rejects.toMatchObject(paused(403));
  });

  it('excluye la tienda en Meili y en la consulta y el conteo de Postgres', async () => {
    const { prisma, products, search } = setup();
    prisma.product.findMany.mockResolvedValue([]);
    prisma.product.count.mockResolvedValue(0);
    await expect(products.searchProducts({ q: 'zapatos' })).resolves.toMatchObject({ data: [], total: 0, searchEngine: 'postgres' });
    expect(search.search).toHaveBeenCalledWith('zapatos', expect.objectContaining({ filter: ['sellerId NOT IN ["store"]'] }));
    const where = expect.objectContaining({ sellerId: { notIn: ['store'] } });
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(prisma.product.count).toHaveBeenCalledWith({ where });
  });

  it('oculta el detalle y perfil al publico y permite consultarlos al admin y listar al dueno', async () => {
    const { products, stores } = setup();
    await expect(products.getProductById(product.id)).rejects.toMatchObject(paused(404));
    await expect(stores.getPublicStore(seller.id)).rejects.toMatchObject(paused(404));
    await expect(stores.getCatalog(seller.id, {})).rejects.toMatchObject(paused(404));
    await expect(products.getProductById(product.id, true)).resolves.toMatchObject({ id: product.id });
    await expect(stores.getPublicStore(seller.id, true)).resolves.toMatchObject({ id: seller.id });
    await expect(products.getMyProducts(seller.userId, {})).resolves.toMatchObject({ data: [{ id: product.id }] });
  });

  it('bloquea publicar, editar y reactivar, pero permite desactivar un producto propio', async () => {
    const { products } = setup();
    await expect(products.createProduct(seller.userId, {} as any)).rejects.toMatchObject(paused(403));
    await expect(products.updateProduct(seller.userId, product.id, {})).rejects.toMatchObject(paused(403));
    await expect(products.updateProductStatus(seller.userId, product.id, 'ACTIVE')).rejects.toMatchObject(paused(403));
    await expect(products.updateProductStatus(seller.userId, product.id, 'PAUSED')).resolves.toMatchObject({ status: 'PAUSED' });
  });

  it('bloquea la compra y canje de destacados, las ofertas, las tarjetas de venta y las ganancias', async () => {
    const { prisma, db, chat } = setup();
    prisma.chatSession.findUnique.mockResolvedValue({ sellerId: seller.id, seller, buyer: { userId: 'buyer' } });
    const featured = new FeaturedService(db, {} as any, {} as any);
    const credits = new FeaturedCreditsService(db, featured, {} as any);
    const offers = new OffersService(db);
    const sales = new SaleOffersService(db, chat, {} as any, {} as any, {} as any);
    await expect(featured.createPlacement(seller.userId, {} as any)).rejects.toMatchObject(paused(403));
    await expect(credits.redeem(seller.userId, 'credit', {} as any)).rejects.toMatchObject(paused(403));
    await expect(offers.createOffer(seller.userId, { salesLimit: 1 } as any)).rejects.toMatchObject(paused(403));
    await expect(sales.create('chat', seller.userId, { quantity: 1 })).rejects.toMatchObject(paused(403));
    await expect(new EarningsService(db).getEarnings(seller.userId)).rejects.toMatchObject(paused(403));
  });

  it('no registra vistas de productos de una tienda pausada', async () => {
    const { db } = setup();
    const redis = { set: jest.fn(), on: jest.fn() };
    const analytics = new AnalyticsService(db, undefined, redis as any);
    await expect(analytics.recordView('PRODUCT', product.id, {})).rejects.toMatchObject(paused(404));
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('bloquea respuestas de venta, permite responder a pedidos pagados y omite el mensaje automatico', async () => {
    const { prisma, chat } = setup();
    const session = { seller, sellerId: seller.id, buyer: { userId: 'buyer' }, buyerId: 'buyer-profile' };
    prisma.chatSession.findUnique.mockResolvedValue(session);
    await expect(chat.saveMessage('chat', seller.userId, 'Hola')).rejects.toMatchObject(paused(403));
    await expect(chat.createAutoReply('chat', product.id, 'buyer-profile')).resolves.toBeNull();
    expect(prisma.message.create).not.toHaveBeenCalled();

    prisma.chatSession.findUnique.mockResolvedValue({ ...session, orderId: 'order' });
    await expect(chat.saveMessage('chat', seller.userId, 'Hola')).rejects.toMatchObject(paused(403));
    prisma.orderTicket.findFirst.mockResolvedValue({ id: 'order' });
    await expect(chat.saveMessage('chat', seller.userId, 'Tu pedido esta listo')).resolves.toMatchObject({ message: { kind: 'SELLER' } });
    expect(prisma.orderTicket.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'order', buyerId: 'buyer-profile', product: { sellerId: seller.id },
        paymentStatus: { in: expect.arrayContaining(['HELD_IN_ESCROW', 'PROCESSING_PAYOUT']) },
      }),
      select: { id: true },
    });
  });
});
