import { LiveStatus } from '@prisma/client';
import { LivesService } from './lives.service';
import { parseTopLikers } from './top-likers.util';

const liker = { userId: 'viewer', name: 'Ana', avatarUrl: null, count: 7 };

it('expone el top del live solo al dueño y al administrador', async () => {
  const live = {
    id: 'live',
    sellerId: 'store',
    seller: { userId: 'owner' },
    _count: { products: 0 },
    products: [],
    topLikers: [liker],
  };
  const prisma = {
    user: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'store' }) },
    live: { findUnique: jest.fn().mockResolvedValue(live) },
    storeFollow: { findMany: jest.fn().mockResolvedValue([]) },
    liveReminder: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new LivesService(prisma as never, {} as never);
  await expect(service.detail('live', 'owner')).resolves.toMatchObject({
    topLikers: [liker],
  });
  await expect(service.detail('live', 'admin', true)).resolves.toMatchObject({
    topLikers: [liker],
  });
  await expect(service.detail('live', 'viewer')).resolves.not.toHaveProperty(
    'topLikers',
  );
  await expect(service.detail('live')).resolves.not.toHaveProperty('topLikers');

  prisma.user.findMany.mockResolvedValue([{ id: 'viewer', displayName:'Andrea', sellerProfile: { logoUrl: 'logo', deletedAt: null } }]);
  await expect(service.detail('live', 'owner')).resolves.toMatchObject({
    topLikers: [{ ...liker, name:'Andrea', avatarUrl: null }],
  });
  prisma.live.findUnique.mockResolvedValue({...live,seller:{userId:'owner',storeName:'Moda',logoUrl:'logo'},topLikers:[{...liker,userId:'owner'}]});
  await expect(service.detail('live','owner')).resolves.toMatchObject({topLikers:[{name:'Moda',avatarUrl:'logo'}]});
  prisma.live.findUnique.mockResolvedValue({ ...live, topLikers: null });
  await expect(service.detail('live', 'owner')).resolves.toMatchObject({
    topLikers: [],
  });
});

describe('parseTopLikers', () => {
  it('acepta un top vacío y conserva el orden y los límites del ranking', () => {
    expect(parseTopLikers([])).toEqual([]);
    const maxLiker = {
      userId: 'u'.repeat(64),
      name: 'n'.repeat(80),
      avatarUrl: 'a'.repeat(500),
      count: 2147483647,
    };
    expect(
      parseTopLikers([maxLiker, { ...liker, name: ' Ana ', extra: true }]),
    ).toEqual([maxLiker, liker]);
    expect(parseTopLikers(Array.from({ length: 5 }, () => liker))).toHaveLength(
      5,
    );
  });

  it.each(
    [
      undefined,
      null,
      liker,
      Array.from({ length: 6 }, () => liker),
      [null],
      [liker, { ...liker, userId: '' }],
      [{ ...liker, userId: 'u'.repeat(65) }],
      [{ ...liker, name: ' ' }],
      [{ ...liker, name: '\u0000' }],
      [{ ...liker, name: '\uD800' }],
      [{ ...liker, name: 'n'.repeat(81) }],
      [{ ...liker, avatarUrl: undefined }],
      [{ ...liker, avatarUrl: 'a'.repeat(501) }],
      [{ ...liker, count: 0 }],
      [{ ...liker, count: '7' }],
      [{ ...liker, count: 1.5 }],
      [{ ...liker, count: 2147483648 }],
    ].map((value) => ({ value })),
  )('rechaza $value', ({ value }) => {
    expect(parseTopLikers(value)).toBeUndefined();
  });
});

describe('topLikers en el webhook de lives', () => {
  const setup = (status: LiveStatus) => {
    const prisma = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      live: {
        findUnique: jest.fn().mockResolvedValue({ id: 'live', status }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      liveProduct: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    return { prisma, service: new LivesService(prisma as never, {} as never) };
  };

  it.each([
    ['live.stats', LiveStatus.LIVE, false],
    ['stream.ended', LiveStatus.LIVE, true],
    ['stream.ended', LiveStatus.ENDED, false],
  ] as const)(
    'guarda el ranking de %s con estado %s',
    async (type, status, closes) => {
      const { prisma, service } = setup(status);
      await expect(
        service.handleServiceEvent({
          id: 'event',
          type,
          liveId: 'live',
          data: { topLikers: [liker], likesCount: 42 },
        }),
      ).resolves.toEqual({ ok: true });
      const [[sql, ...params]] = prisma.$executeRaw.mock.calls as [
        TemplateStringsArray,
        ...unknown[],
      ][];
      expect(sql.join('?')).toContain(
        '"topLikers"     = COALESCE(?::jsonb, "topLikers")',
      );
      expect(params).toEqual([
        type === 'live.stats' ? null : 0,
        0,
        0,
        0,
        42,
        0,
        JSON.stringify([liker]),
        'live',
        type === 'stream.ended',
      ]);
      expect(prisma.live.updateMany).toHaveBeenCalledTimes(closes ? 1 : 0);
    },
  );

  it.each([
    { topLikers: [{ ...liker, count: -1 }], json: null },
    { topLikers: [], json: '[]' },
  ])(
    'actualiza otros contadores con $topLikers',
    async ({ topLikers, json }) => {
      const { prisma, service } = setup(LiveStatus.LIVE);
      await service.handleServiceEvent({
        id: 'event',
        type: 'live.stats',
        liveId: 'live',
        data: { topLikers, viewerCount: 2, likesCount: 42 },
      });
      expect(prisma.$executeRaw).toHaveBeenCalledWith(
        expect.any(Array),
        2,
        0,
        2,
        0,
        42,
        0,
        json,
        'live',
        false,
      );
    },
  );
});
