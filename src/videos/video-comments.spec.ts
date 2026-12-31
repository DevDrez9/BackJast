import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import { FeedService } from './feed.service';
import { VideoCommentsService } from './video-comments.service';
import { VideosController } from './videos.module';
import { VideosService } from './videos.service';

const buyer = {
  id: 'buyer',
  displayName: null,
  email: 'ana.lopez@example.com',
  profilePictureUrl: 'buyer.jpg',
  sellerProfile: null,
  _count: { followsReceived: 2 },
};
const store = { id: 'store', storeName: 'Tienda', logoUrl: 'store.jpg', followersCount: 4 };
const createdAt = new Date('2026-12-25T20:00:00Z');
const comment = {
  id: 'one',
  userId: buyer.id,
  user: buyer,
  text: 'Hola',
  createdAt,
};
const viewer = { userId: buyer.id };
const visibleToBuyer = {
  status: 'ACTIVE',
  deletedAt: null,
  blocksSent: { none: { blockedId: buyer.id } },
  blocksReceived: { none: { blockerId: buyer.id } },
};

function setup() {
  const mocks = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: { findFirst: jest.fn().mockResolvedValue(buyer) },
    storeVideo: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ authorId: buyer.id, seller: null }),
      count: jest.fn().mockResolvedValue(2),
    },
    storeVideoComment: {
      create: jest.fn().mockResolvedValue(comment),
      findMany: jest.fn().mockResolvedValue([comment]),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
    },
  };
  const tx = {
    ...mocks,
    $queryRaw: jest.fn().mockResolvedValue([{ id: buyer.id }]),
  };
  const db = { ...mocks, $transaction: jest.fn((run) => run(tx)) };
  const redis = { incrementAndGetCounter: jest.fn().mockResolvedValue(1) };
  const videos = {
    videoPage: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
  };
  return {
    db,
    tx,
    redis,
    videos,
    service: new VideoCommentsService(
      db as never,
      redis as never,
      videos as never,
    ),
  };
}

it('publica texto saneado con identidad pública y permisos del creador', async () => {
  const { service, db, redis } = setup();
  const text = 'Hola, mi número es 7000-0002 o wa.me/59170000002';
  db.storeVideoComment.create.mockResolvedValueOnce({ ...comment, text });
  await expect(
    service.create('video', ` <b>${text}</b> `, viewer),
  ).resolves.toEqual({
    id: 'one',
    text,
    createdAt,
    author: {
      userId: buyer.id,
      name: 'Ana Lopez',
      avatarUrl: 'buyer.jpg',
      sellerId: null,
      isFollowing: false,
    },
    isMine: true,
    isCreator: true,
    canDelete: true,
  });
  expect(db.storeVideoComment.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: { videoId: 'video', userId: buyer.id, text },
    }),
  );
  expect(redis.incrementAndGetCounter).toHaveBeenCalledWith(
    'video:comment:buyer',
    60,
  );
});

it.each([
  [' <b></b> ', 'entre 1 y 200'],
  ['a'.repeat(201), 'entre 1 y 200'],
  ['wa.me/59170000002 y hola@example.com', 'correo'],
  ['https://example.com', 'enlace'],
  ['p.u.t.a', 'malas palabras'],
])('rechaza comentarios inválidos antes de escribir', async (text, reason) => {
  const { service, db, redis } = setup();
  await expect(service.create('video', text, viewer)).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining(reason),
  });
  expect(redis.incrementAndGetCounter).not.toHaveBeenCalled();
  expect(db.storeVideoComment.create).not.toHaveBeenCalled();
});

it('exige un video visible y una cuenta habilitada para publicar', async () => {
  const { service, db, tx } = setup();
  db.storeVideo.findFirst.mockResolvedValueOnce(null);
  await expect(service.create('video', 'Hola', viewer)).rejects.toMatchObject({
    status: 404,
  });
  expect(db.storeVideo.findFirst.mock.calls[0][0].where).toMatchObject({
    id: 'video',
    status: 'READY',
    deletedAt: null,
    expiresAt: { gt: expect.any(Date) },
    OR: expect.arrayContaining([
      expect.objectContaining({
        authorType: 'SELLER',
        seller: expect.objectContaining({ user: visibleToBuyer }),
      }),
      { authorType: 'BUYER', author: visibleToBuyer },
    ]),
    AND: [
      {
        OR: [
          { authorType: { not: 'ADMIN' } },
          { authorId: null },
          {
            author: {
              blocksSent: visibleToBuyer.blocksSent,
              blocksReceived: visibleToBuyer.blocksReceived,
            },
          },
        ],
      },
    ],
  });
  tx.$queryRaw.mockResolvedValueOnce([]);
  await expect(service.create('video', 'Hola', viewer)).rejects.toMatchObject({
    status: 403,
  });
  expect(db.storeVideoComment.create).not.toHaveBeenCalled();
});

it('permite el décimo comentario y limita el undécimo en cualquier video', async () => {
  const { service, redis, db } = setup();
  redis.incrementAndGetCounter
    .mockResolvedValueOnce(10)
    .mockResolvedValueOnce(11);
  await expect(service.create('video', 'Hola', viewer)).resolves.toMatchObject({
    id: 'one',
  });
  await expect(
    service.create('otro-video', 'Hola', viewer),
  ).rejects.toMatchObject({ status: 429 });
  expect(redis.incrementAndGetCounter.mock.calls).toEqual([
    ['video:comment:buyer', 60],
    ['video:comment:buyer', 60],
  ]);
  expect(db.storeVideoComment.create).toHaveBeenCalledTimes(1);
});

it('filtra autores suspendidos, eliminados y bloqueados antes de paginar', async () => {
  const { service, db } = setup();
  db.$queryRaw.mockResolvedValue([{ id: 'paused' }]);
  const rows = Array.from({ length: 21 }, (_, n) => ({
    ...comment,
    id: `00000000-0000-4000-8000-${String(30 - n).padStart(12, '0')}`,
    user: { ...buyer, sellerProfile: { ...store, followers: [{ userId: buyer.id }] } },
  }));
  db.storeVideoComment.findMany.mockResolvedValueOnce(rows);
  const first = await service.list('video', undefined, viewer);
  expect(first.items).toHaveLength(20);
  expect(first.nextCursor).toBe(
    Buffer.from(`${createdAt.toISOString()}|${rows[19].id}`).toString('base64url'),
  );
  expect(first.items[0].author).toEqual({
    userId: buyer.id,
    name: 'Tienda',
    avatarUrl: 'store.jpg',
    sellerId: 'store',
    isFollowing: true,
  });
  expect(db.storeVideoComment.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { videoId: 'video', user: visibleToBuyer },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 21,
    }),
  );
  expect(
    db.storeVideoComment.findMany.mock.calls[0][0].include.user.select
      .sellerProfile.where,
  ).toMatchObject({
    deletedAt: null,
    id: { notIn: ['paused'] },
    user: visibleToBuyer,
  });
  // Tras borrar el último comentario de la primera página, queda el de igual fecha e ID menor.
  db.storeVideoComment.findMany.mockResolvedValueOnce([rows[20]]);
  await expect(service.list('video', first.nextCursor!, viewer)).resolves.toMatchObject({
    items: [{ id: rows[20].id }],
    nextCursor: null,
  });
  expect(db.storeVideoComment.findUnique).not.toHaveBeenCalled();
  expect(db.storeVideoComment.findMany.mock.calls[1][0].where.OR).toEqual([
    { createdAt: { lt: createdAt } },
    { createdAt, id: { lt: rows[19].id } },
  ]);
  await expect(service.list('video', 'incorrecto', viewer)).rejects.toMatchObject({ status: 400 });
  await expect(service.list('video')).resolves.toMatchObject({
    items: [{ isMine: false, canDelete: false }],
  });
});

it('carga los seguimientos de personas con los comentarios y oculta al creador oficial', async () => {
  const { service, db } = setup();
  db.storeVideo.findFirst.mockResolvedValue({ authorId: buyer.id, seller: null, authorType: 'ADMIN' });
  const session = { userId: 'viewer', roles: [Role.ADMIN] };
  db.storeVideoComment.findMany.mockResolvedValue([
    { ...comment, user: { ...buyer, followsReceived: [{ followerId: session.userId }] } },
  ]);
  await expect(service.list('video', undefined, session)).resolves.toMatchObject({
    items: [{ author: { isFollowing: true, sellerId: null }, isCreator: false, canDelete: true }],
  });
  expect(db.storeVideoComment.findMany).toHaveBeenCalledTimes(1);
  expect(db.storeVideoComment.findMany.mock.calls[0][0].include.user.select.followsReceived.where)
    .toMatchObject({ followerId: session.userId, followed: { sellerProfile: { isNot: { deletedAt: null } } } });
  await expect(service.create('video', 'Hola', viewer)).resolves.toMatchObject({
    isCreator: false, canDelete: true,
  });
});

it.each([
  [
    'autor del comentario',
    'commenter',
    [],
    { authorId: 'owner', seller: null },
  ],
  [
    'dueño de la tienda',
    'owner',
    [],
    { authorId: null, seller: { userId: 'owner' } },
  ],
  ['dueño comprador', 'owner', [], { authorId: 'owner', seller: null }],
  ['admin', 'admin', [Role.ADMIN], { authorId: 'owner', seller: null }],
] as const)(
  'permite borrar a %s aunque el video haya vencido',
  async (_case, userId, roles, video) => {
    const { service, db } = setup();
    db.storeVideoComment.findUnique.mockResolvedValue({
      userId: 'commenter',
      video,
    });
    await expect(
      service.remove('video', 'comment', { userId, roles: [...roles] }),
    ).resolves.toEqual({ deleted: true });
    expect(db.storeVideo.findFirst).not.toHaveBeenCalled();
    expect(db.storeVideoComment.deleteMany).toHaveBeenCalledWith({
      where: { id: 'comment', videoId: 'video' },
    });
  },
);

it('impide que un ajeno borre y comprueba la pertenencia al video', async () => {
  const { service, db } = setup();
  db.storeVideoComment.findUnique.mockResolvedValueOnce({
    userId: 'commenter',
    video: { authorId: 'owner' },
  });
  await expect(
    service.remove('video', 'comment', viewer),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.remove('wrong-video', 'comment', {
      userId: 'admin',
      roles: [Role.ADMIN],
    }),
  ).rejects.toMatchObject({ status: 404 });
  expect(db.storeVideoComment.findUnique.mock.calls[1][0].where).toEqual({
    id: 'comment',
    videoId: 'wrong-video',
  });
  expect(db.storeVideoComment.deleteMany).not.toHaveBeenCalled();
});

it('devuelve el perfil de comprador y pagina únicamente sus videos publicados y vigentes', async () => {
  const { service, db, videos } = setup();
  await expect(service.profile(buyer.id)).resolves.toEqual({
    userId: buyer.id,
    name: 'Ana Lopez',
    avatarUrl: 'buyer.jpg',
    sellerId: null,
    isFollowing: false,
    followersCount: 2,
    videosCount: 2,
  });
  await expect(service.authorVideos(buyer.id, 'cursor')).resolves.toEqual({
    items: [],
    nextCursor: null,
  });
  const where = {
    authorId: buyer.id,
    authorType: 'BUYER',
    deletedAt: null,
    status: 'READY',
    expiresAt: { gt: expect.any(Date) },
    publishedAt: { not: null },
    author: { status: 'ACTIVE', deletedAt: null },
  };
  expect(db.storeVideo.count).toHaveBeenCalledWith({ where });
  expect(videos.videoPage).toHaveBeenCalledWith(where, undefined, 'cursor');
});

it('devuelve la identidad y el conteo de una tienda activa', async () => {
  const { service, db } = setup();
  db.user.findFirst.mockResolvedValue({ ...buyer, sellerProfile: store });
  await expect(service.profile(buyer.id)).resolves.toEqual({
    userId: buyer.id,
    name: 'Tienda',
    avatarUrl: 'store.jpg',
    sellerId: 'store',
    isFollowing: false,
    followersCount: 4,
    videosCount: 2,
  });
  expect(db.storeVideo.count.mock.calls[0][0].where).toMatchObject({
    authorType: 'SELLER',
    seller: { id: 'store' },
  });
});

it('responde 404 en ambos endpoints si el perfil no es visible', async () => {
  const { service, db, videos } = setup();
  db.user.findFirst.mockResolvedValue(null);
  await expect(service.profile('blocked', buyer.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    service.authorVideos('blocked', undefined, buyer.id),
  ).rejects.toMatchObject({ status: 404 });
  for (const [{ where }] of db.user.findFirst.mock.calls)
    expect(where).toEqual({ id: 'blocked', ...visibleToBuyer });
  expect(videos.videoPage).not.toHaveBeenCalled();
});

it('registra el perfil y sus videos en rutas distintas del detalle', async () => {
  const module = await Test.createTestingModule({
    controllers: [VideosController],
    providers: [VideosService, FeedService, VideoCommentsService].map(
      (provide) => ({ provide, useValue: {} }),
    ),
  }).compile();
  const app = module.createNestApplication();
  try {
    await app.init();
    const routes = app.getHttpAdapter().getInstance().router.stack;
    const matches = (path: string) =>
      routes
        .filter((layer) => layer.route?.methods.get && layer.match(path))
        .map((layer) => layer.route.path);
    expect(matches('/videos/authors/buyer')).toEqual([
      '/videos/authors/:userId',
    ]);
    expect(matches('/videos/authors/buyer/videos')).toEqual([
      '/videos/authors/:userId/videos',
    ]);
    expect(matches('/videos/video')).toEqual(['/videos/:id']);
  } finally {
    await app.close();
  }
});
