import { LiveForScore, InterestSignals, rankLives, scoreLive } from './live-recommendations.util';
import { LivesService } from './lives.service';

const now = new Date('2026-11-21T20:00:00Z');
const live: LiveForScore = {
  id: 'live', sellerId: 'store', title: 'Zapatillas', tags: ['nuevo'],
  categoryId: 'clothes', storeName: 'Calzados', productTitles: ['Botas'],
  productCategoryIds: ['shoes'], viewerCount: 0,
};
const cold: InterestSignals = { terms: [], categories: new Map() };

describe('recomendaciones v2', () => {
  it.each([
    [{ terms: ['zapatilla'] }, 3, 'Porque buscaste "zapatilla"'],
    [{ terms: ['bota'] }, 2, 'Porque buscaste "bota"'],
    [{ terms: ['calzado'] }, 1, 'Porque buscaste "calzado"'],
    [{ searches: [{ terms: ['zapatilla'], categoryId: 'clothes', createdAt: '2026-11-14T20:00:00Z' }] }, 2.5, 'Porque buscaste "zapatilla"'],
    [{ searches: [{ terms: ['zapatilla'], categoryId: 'clothes', createdAt: '2026-10-21T20:00:00Z' }] }, 0, 'Popular ahora'],
    [{ categories: new Map([['clothes', 5]]) }, 6, 'Popular ahora'],
    [{ following: ['store'] }, 8, 'Tienda que sigues'],
    [{ reminders: ['live'] }, 10, 'Te recordamos este live'],
    [{ reminders: ['other'] }, 0, 'Popular ahora'],
    [{ affinity: ['store'] }, 2, 'Popular ahora'],
  ] as [Partial<InterestSignals>, number, string][])('puntúa la señal %j', (signals, score, reason) => {
    expect(rankLives([live], { ...cold, ...signals }, 1, 'live', now)[0]).toMatchObject({ score, reason, matched: score > 0 });
  });

  it('prioriza coincidencias y aplica diversidad de tienda y categoría', () => {
    const list = [
      { ...live, id: 'a' }, { ...live, id: 'b' }, { ...live, id: 'c' },
      { ...live, id: 'd', sellerId: 'other', categoryId: 'other' },
      { ...live, id: 'e', title: 'Camisa', viewerCount: 500, sellerId: 'other', categoryId: 'other' },
    ];
    expect(rankLives(list, { ...cold, terms: ['zapatilla'] }, 5, 'live', now).map(({ id }) => id)).toEqual(['a', 'b', 'd', 'c', 'e']);
  });

  it('en frío usa popularidad y desempata con frescura; próximos omite popularidad', () => {
    const fresh = { ...live, id: 'fresh', startedAt: new Date(now.getTime() - 60_000), viewerCount: 9 };
    const popular = { ...live, id: 'popular', viewerCount: 99 };
    expect(rankLives([fresh, popular], cold, 2, 'live', now).map(({ id, reason }) => [id, reason])).toEqual([
      ['popular', 'Popular ahora'], ['fresh', 'Recién empezó'],
    ]);
    expect(scoreLive(popular, cold, 'live', now)).toBe(1);
    expect(scoreLive({ ...popular, scheduledAt: new Date(now.getTime() + 60_000) }, cold, 'upcoming', now)).toBe(1);
  });

  it('filtra tiendas inactivas, eliminadas y la propia; conserva intereses de invitados', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([]), live: { findMany: jest.fn().mockResolvedValue([]) } };
    const redis = { getJson: jest.fn().mockResolvedValue({ searches: [], categories: [], following: [], reminders: [], affinity: [] }) };
    const service = new LivesService(prisma as never, {} as never, redis as never);
    await service.recommended('buyer', { section: 'upcoming' });
    expect(prisma.live.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: 'SCHEDULED', scheduledAt: { gte: expect.any(Date), lt: expect.any(Date) }, seller: {
        deletedAt: null, user: { status: 'ACTIVE' }, userId: { not: 'buyer' },
      } },
    }));
    expect(redis.getJson).toHaveBeenCalledWith('reco:signals:buyer');
    prisma.live.findMany.mockResolvedValue([{ ...live, products: [], seller: { id: 'store', storeName: 'Calzados' }, _count: { products: 0 } }]);
    const response = await service.recommended(null, { interests: 'Zapatillas' });
    expect(response).toMatchObject({ personalized: true, data: [{ reason: 'Porque buscaste "zapatilla"' }] });
  });

  it('acepta el motivo del feed general que manda la app y rechaza los desconocidos', async () => {
    const redis = { incrementCounter: jest.fn().mockResolvedValue(true) };
    const service = new LivesService({} as never, {} as never, redis as never);
    const event = { liveId: 'live', section: 'live', kind: 'impression' } as const;
    await expect(service.recordRecommendation({ ...event, reason: 'En vivo ahora' })).resolves.toEqual({ ok: true });
    expect(redis.incrementCounter).toHaveBeenCalledTimes(1);
    await expect(service.recordRecommendation({ ...event, reason: 'Otro' })).rejects.toThrow('Motivo de recomendación inválido');
  });
});

