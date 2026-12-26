import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { StoresService } from './stores/stores.service';
import { BusinessDto, EditBusinessDto, BusinessOrderDto } from './stores/community.dto';
import { UpdateStoreProfileDto } from './stores/dto/update-store-profile.dto';
import { CreateProductDto } from './products/dto/create-product.dto';
import { ReviewsService } from './reviews/reviews.service';
import { ChatService } from './chat/chat.service';
import { LivesService } from './lives/lives.service';
import { HomeService } from './home/home.service';

jest.mock('./plans/store-availability', () => ({ sellingStoresWhere: async () => ({}), pausedStores: async () => [] }));
jest.mock('./plans/sales-limit.util', () => ({ salesBlockedSellers: async () => new Map() }));

function fixture() {
  const cache = { get: jest.fn().mockResolvedValue(undefined), set: jest.fn(), del: jest.fn() };
  const db: any = {
    appSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    sellerProfile: { findFirst: jest.fn().mockResolvedValue({ id: 's' }), findMany: jest.fn(), groupBy: jest.fn() },
    storeBusiness: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    storeFollow: { updateMany: jest.fn() },
    product: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    viewDaily: { groupBy: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: (fn: any) => fn(db),
  };
  return { db, cache, service: new StoresService(db, null as never, null as never, cache as never) };
}
const business = { name: 'Moda', color: 'berry', icon: 'shirt' };
it('valida negocios, orden y límites de campos', () => {
  expect(validateSync(plainToInstance(BusinessDto, business))).toHaveLength(0);
  expect(
    validateSync(plainToInstance(BusinessDto, { name: ' ', color: 'red', icon: 'car', description: 'a'.repeat(201) })),
  ).toHaveLength(4);
  expect(validateSync(plainToInstance(EditBusinessDto, { color: null }))).toHaveLength(1);
  expect(validateSync(plainToInstance(BusinessOrderDto, { ids: ['a', 'a'] })).length).toBeGreaterThan(0);
});
it('bloquea la tienda antes de contar y no crea un sexto negocio', async () => {
  const { db, service } = fixture();
  db.storeBusiness.findMany.mockResolvedValue(Array(5).fill({}));
  await expect(service.businesses('u', { create: business })).rejects.toMatchObject({ status: 409 });
  expect(db.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
  expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.storeBusiness.findMany.mock.invocationCallOrder[0]);
  expect(db.storeBusiness.create).not.toHaveBeenCalled();
});
it('crea, cambia, ordena y desvincula solo negocios propios', async () => {
  const { db, service } = fixture();
  db.storeBusiness.findMany.mockResolvedValue([
    { id: 'a', sortOrder: 0 },
    { id: 'b', sortOrder: 1 },
  ]);
  await service.businesses('u', { create: business });
  expect(db.storeBusiness.create).toHaveBeenCalledWith({ data: { ...business, sellerId: 's', sortOrder: 2 } });
  await expect(service.businesses('u', { id: 'ajeno' })).rejects.toMatchObject({ status: 404 });
  await expect(service.businesses('u', { ids: ['a'] })).rejects.toMatchObject({ status: 400 });
  await service.businesses('u', { id: 'a', data: { name: 'Otro' } });
  await service.businesses('u', { ids: ['b', 'a'] });
  expect(db.storeBusiness.update).toHaveBeenCalledWith({ where: { id: 'b' }, data: { sortOrder: 0 } });
  await service.businesses('u', { id: 'a' });
  expect(db.product.updateMany).toHaveBeenCalledWith({ where: { businessId: 'a' }, data: { businessId: null } });
});
it('guarda la preferencia solo en el seguimiento propio', async () => {
  const { db, service } = fixture();
  db.storeFollow.updateMany.mockResolvedValue({ count: 1 });
  await service.preference('u', 's', false);
  expect(db.storeFollow.updateMany).toHaveBeenCalledWith({
    where: { userId: 'u', sellerId: 's' },
    data: { notifyLives: false },
  });
});
it('filtra pines por consentimiento y agrupa las restantes sin coordenadas privadas', async () => {
  const { db, service } = fixture();
  db.sellerProfile.findMany.mockResolvedValue([{ id: 's' }]);
  db.sellerProfile.groupBy.mockResolvedValue([{ city: 'La Paz', department: 'LA_PAZ', _count: { _all: 3 } }]);
  const data = await service.map({ north: 1, south: -1, east: 2, west: -2 });
  const args = db.sellerProfile.findMany.mock.calls[0][0];
  expect(args).toMatchObject({
    take: 200,
    where: { showOnMap: true, publicLat: { lte: 1, gte: -1 }, publicLng: { lte: 2, gte: -2 } },
  });
  expect(JSON.stringify(args.select)).not.toContain('pickup');
  expect(data.cities[0].count).toBe(3);
  expect(db.sellerProfile.groupBy.mock.calls[0][0].where.AND[1].id.notIn).toEqual(['s']);
  expect(
    validateSync(plainToInstance(UpdateStoreProfileDto, { publicLat: 91, publicLng: -190, publicAddress: 'x'.repeat(121) })),
  ).toHaveLength(3);
});
it('ordena el muro por actividad y vistas, pagina y cachea cinco minutos', async () => {
  const { db, service, cache } = fixture();
  db.sellerProfile.findMany.mockResolvedValue(
    ['a', 'b'].map((id) => ({
      id,
      products: [{ imageUrls: ['uno', 'dos'] }],
      lives: [],
      _count: { products: 1, followers: 2, lives: 1, videos: 2 },
    })),
  );
  db.viewDaily.groupBy.mockResolvedValue([{ targetId: 'b', _sum: { views: 4 } }]);
  expect(await service.wall({ limit: 1 })).toMatchObject({
    items: [{ id: 'b', previewImages: ['uno'], score: 19 }],
    nextCursor: 1,
  });
  expect(cache.set).toHaveBeenCalledWith(expect.any(String), expect.any(Array), 300000);
});
it('limita el relleno a publicaciones recientes y la caché a tres minutos', async () => {
  const { db, cache } = fixture();
  const analytics = { topByViews: jest.fn().mockResolvedValue([]) };
  const home = new HomeService(db, analytics as never, { getActiveSponsored: async () => [] } as never, cache as never);
  await home.getFeatured({});
  expect(analytics.topByViews).toHaveBeenCalledWith('PRODUCT', 7, 240);
  expect(db.product.findMany.mock.calls.at(-1)[0].where.publishedAt.gte).toBeInstanceOf(Date);
  expect(cache.set).toHaveBeenCalledWith(expect.any(String), expect.anything(), 180000);
});
it('solo muestra el perfil de quien participó y separa identidad personal y comercial', async () => {
  const { db } = fixture();
  db.live = { findFirst: async () => ({ seller: { userId: 'owner' } }) };
  db.user = {
    findFirst: jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({
        displayName: 'Ana',
        profilePictureUrl: 'foto',
        _count: { storeFollows: 3 },
        sellerProfile: { id: 's', storeName: 'Moda', logoUrl: 'logo', _count: { products: 1 } },
      }),
  };
  db.review = { aggregate: async () => ({ _avg: { rating: 4 }, _count: 2 }) };
  const live = new LivesService(db, {} as never);
  await expect(live.participant('l', 'other')).rejects.toMatchObject({ status: 404 });
  const query = db.user.findFirst.mock.calls[0][0];
  expect(query.where.liveViewers).toEqual({ some: { liveId: 'l' } });
  expect(JSON.stringify(query.select)).not.toMatch(/email|phone/i);
  expect(await live.participant('l', 'u')).toMatchObject({
    name: 'Ana',
    avatarUrl: 'foto',
    store: { storeName: 'Moda', logoUrl: 'logo', rating: 4 },
  });
  expect(await live.participant('l', 'owner')).toMatchObject({ name: 'Moda', avatarUrl: 'logo' });
});
it('permite una reseña por chat pagado, solo al comprador y expone su estado', async () => {
  const { db } = fixture();
  const session: any = {
    buyer: { userId: 'u' },
    seller: { userId: 's' },
    buyerId: 'b',
    sellerId: 's',
    stage: 'POR_CONCRETAR',
  };
  db.chatSession = { findUnique: async () => session };
  db.saleOffer = { findFirst: async () => null };
  db.review = { create: jest.fn().mockResolvedValueOnce({ id: 'r' }).mockRejectedValue({ code: 'P2002' }) };
  const reviews = new ReviewsService(db, {} as never),
    chat = new ChatService(db);
  const review = (user = 'u') => reviews.createChatReview('c', user, { rating: 5 });
  await expect(review()).rejects.toMatchObject({ status: 400 });
  session.stage = 'VENTA_CONCLUIDA';
  await expect(review('s')).rejects.toMatchObject({ status: 403 });
  expect(await chat.getSessionDetail('c', 'u')).toMatchObject({ canReview: true, reviewId: null });
  expect(await review()).toEqual({ id: 'r' });
  session.review = { id: 'r' };
  expect(await chat.getSessionDetail('c', 'u')).toMatchObject({ canReview: false, reviewId: 'r' });
  await expect(review()).rejects.toMatchObject({ status: 400 });
});
it.each([10, 11])('valida el límite de imágenes con %i archivos', (count) => {
  const dto = plainToInstance(CreateProductDto, { imageUrls: Array(count).fill('https://images.example.com/a.jpg') });
  expect(validateSync(dto).some((e) => e.property === 'imageUrls')).toBe(count > 10);
});
