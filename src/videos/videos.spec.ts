import { VideosService, videoDto } from './videos.service';
import { visibleSeller } from './video-visibility';
import { VideoCleanup, uploadTicket, hour, VideoEvent } from './video-media';
import { FeedService, feedScore, mix, mixForYou } from './feed.service';
import { VideosController } from './videos.module';
import { signLivesBody } from '../lives/lives-security.util';
import { createHmac } from 'node:crypto';

const id = 'abc12345-1234-4123-8123-123456789012';
const base = 'https://media.example';
const event: VideoEvent = {
  videoId: id,
  purpose: 'STORE',
  status: 'READY',
  videoUrl: base + '/media/v/' + id + '.mp4',
  posterUrl: base + '/media/v/' + id + '.jpg',
  width: 720,
  height: 1280,
  durationMs: 12345,
  sizeBytes: 4000,
};
function setup() {
  const model = () => ({
    findUnique: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    deleteMany: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  });
  const db: any = {
    storeVideo: model(),
    chatVideo: model(),
    videoDeletion: { ...model(), upsert: jest.fn() },
    sellerProfile: {
      findUnique: jest.fn().mockResolvedValue({ id: 's' }),
      findFirst: jest.fn(),
    },
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn(),
    $transaction: jest.fn((fn) =>
      typeof fn === 'function' ? fn(db) : Promise.all(fn),
    ),
  };
  const redis: any = {
    acquire: jest.fn(),
    setJson: jest.fn().mockResolvedValue(false),
  };
  const chat: any = {
    checkMessageAccess: jest.fn(),
    saveVideo: jest.fn().mockResolvedValue({ message: {} }),
  };
  const gateway: any = { publishMessage: jest.fn() },
    hub: any = { emitToUser: jest.fn() };
  const cleanup = new VideoCleanup(db);
  const service = new VideosService(db, redis, chat, gateway, hub, cleanup);
  return { db, redis, chat, gateway, hub, cleanup, service };
}
beforeEach(() => {
  jest.replaceProperty(process, 'env', {
    ...process.env,
    VIDEOS_PUBLIC_URL: base,
    LIVES_TOKEN_SECRET: 'token',
    LIVES_SERVICE_SECRET: 'secret',
  });
});
afterEach(() => jest.restoreAllMocks());
it.each([
  ['STORE', 'SELLER', 600, 180],
  ['STORE', 'BUYER', 300, 60],
  ['STORE', 'ADMIN', 600, 180],
  ['CHAT', 'SELLER', 80, 15],
] as const)(
  'firma los límites de %s para %s',
  (purpose, author, mb, seconds) => {
    const t = uploadTicket('u', purpose, author),
      [h, p, s] = t.token.split('.');
    expect(s).toBe(
      createHmac('sha256', 'token')
        .update(h + '.' + p)
        .digest('base64url'),
    );
    const c = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(c).toMatchObject({
      iss: 'back-market',
      aud: 'videos',
      sub: 'u',
      videoId: t.videoId,
      purpose,
      maxBytes: mb * 1024 ** 2,
      maxDurationMs: seconds * 1000,
    });
    expect(c.exp - c.iat).toBe(1800);
    expect(t.uploadUrl).toBe(base + '/videos-api/v1/uploads/' + t.videoId);
  },
);
it.each([
  ['https://wa.me/59170000002 y https://example.com', 'Quita el correo o el enlace ajeno a WhatsApp del texto del video.'],
  ['p.u.t.a', 'Quita las malas palabras del texto del video.'],
])(
  'rechaza el caption %s con su mensaje específico',
  async (caption, message) => {
    const { db, service } = setup();
    await expect(service.upload('u', { caption })).rejects.toMatchObject({
      status: 400,
      response: { message },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  },
);
it('bloquea la tienda antes de contar', async () => {
  const { db, service } = setup();
  db.$queryRaw.mockResolvedValue([{ id: 's' }]);
  db.storeVideo.count.mockResolvedValue(10);
  await expect(service.upload('u', {})).rejects.toMatchObject({
    status: 409,
    response: { code: 'VIDEO_LIMIT' },
  });
  expect(db.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
  expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
    db.storeVideo.count.mock.invocationCallOrder[0],
  );
  expect(db.storeVideo.create).not.toHaveBeenCalled();
});
it.each([
  ['BUYER', 3, { authorType: 'BUYER', authorId: 'u' }],
  ['ADMIN', 20, { authorType: 'ADMIN' }],
] as const)(
  'reserva y limita los videos de %s con bloqueo',
  async (authorType, max, scope) => {
    const { db, service } = setup();
    const official = authorType === 'ADMIN';
    db.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
      sql.join('').includes('FROM "User"') ? [{ id: 'u' }] : [],
    );
    db.storeVideo.count
      .mockResolvedValueOnce(max)
      .mockResolvedValueOnce(max - 1);
    const caption = 'Llámame al 7000-0002 o https://wa.me/59170000002';
    const upload = () => service.upload('u', { caption }, official);
    await expect(upload()).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'VIDEO_LIMIT',
        message: `Ya tienes ${max} videos activos. Borra uno para subir otro.`,
      },
    });
    expect(db.storeVideo.count.mock.calls[0][0].where).toMatchObject(scope);
    expect(db.storeVideo.count.mock.calls[0][0].where.authorId).toBe(
      official ? undefined : 'u',
    );
    const lock = official ? db.$executeRaw : db.$queryRaw;
    expect(lock.mock.calls.at(-1)[0].join('')).toContain(
      official ? 'pg_advisory_xact_lock' : 'FOR UPDATE',
    );
    expect(lock.mock.invocationCallOrder.at(-1)).toBeLessThan(
      db.storeVideo.count.mock.invocationCallOrder[0],
    );
    const ticket = await upload();
    expect(db.storeVideo.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: ticket.videoId,
        authorType,
        authorId: 'u',
        caption,
      }),
    });
    expect(db.sellerProfile.findUnique).not.toHaveBeenCalled();
    await expect(
      service.upload('u', { caption: 'https://example.com' }, official),
    ).rejects.toMatchObject({ status: 400 });
  },
);

it.each(['productId', 'businessId'])(
  'impide que un comprador etiquete %s',
  async (field) => {
    const { db, service } = setup();
    await expect(service.upload('u', { [field]: id })).rejects.toMatchObject({
      status: 400,
      response: {
        message: 'Solo las tiendas pueden etiquetar productos o negocios',
      },
    });
    expect(db.storeVideo.create).not.toHaveBeenCalled();
  },
);

it.each([
  ['SELLER', 's', 10, 180, 600],
  ['BUYER', null, 3, 60, 300],
] as const)(
  'devuelve los límites de %s',
  async (authorType, sellerId, maxActive, maxDurationSec, mb) => {
    const { db, service } = setup();
    db.sellerProfile.findFirst.mockResolvedValue(
      sellerId ? { id: sellerId } : null,
    );
    db.storeVideo.count.mockResolvedValue(2);
    await expect(service.limits('u')).resolves.toEqual({
      authorType,
      maxActive,
      activeCount: 2,
      maxDurationSec,
      maxBytes: mb * 1024 ** 2,
      days: 7,
    });
    expect(db.storeVideo.count.mock.calls[0][0].where).toMatchObject(
      sellerId ? { authorType, sellerId } : { authorType, authorId: 'u' },
    );
  },
);

it.each([
  ['SELLER', 180000],
  ['BUYER', 60000],
  ['ADMIN', 180000],
])(
  'valida la duración de %s con 500 ms de tolerancia',
  async (authorType, durationMs) => {
    const { db, service } = setup();
    db.storeVideo.findUnique.mockResolvedValue({
      status: 'UPLOADING',
      authorType,
    });
    await expect(
      service.event({ ...event, durationMs: durationMs + 501 }),
    ).rejects.toMatchObject({ status: 400 });
    for (const duration of [durationMs, durationMs + 500])
      await expect(
        service.event({ ...event, durationMs: duration }),
      ).resolves.toEqual({ ok: true });
    expect(db.storeVideo.updateMany).toHaveBeenCalledTimes(2);
  },
);
it('valida participación y limita por emisor', async () => {
  const { db, chat, service } = setup();
  db.chatVideo.count.mockResolvedValue(20);
  await expect(service.chatUpload('u', 'session')).rejects.toMatchObject({
    status: 429,
  });
  expect(chat.checkMessageAccess).toHaveBeenCalledWith('session', 'u');
  expect(db.chatVideo.create).not.toHaveBeenCalled();
});
it('solo acepta eventos firmados y URLs exactas, no prolonga la publicación', async () => {
  const { db, service } = setup(),
    c = new VideosController(service, {} as never, {} as never);
  const req: any = { rawBody: Buffer.from(JSON.stringify(event)) },
    ts = String(Math.floor(Date.now() / 1000));
  expect(() => c.event(req, ts, 'bad', event)).toThrow();
  db.storeVideo.findUnique.mockResolvedValue({
    status: 'UPLOADING',
    authorType: 'SELLER',
  });
  for (const field of ['videoUrl', 'posterUrl'])
    await expect(
      service.event({ ...event, [field]: base + '.evil/v.mp4' }),
    ).rejects.toMatchObject({ status: 400 });
  await c.event(req, ts, signLivesBody('secret', ts, req.rawBody), event);
  const { data, where } = db.storeVideo.updateMany.mock.calls[0][0];
  expect(+data.expiresAt - +data.publishedAt).toBe(168 * hour);
  expect(where.status.in).toEqual(['UPLOADING', 'PROCESSING']);
  db.storeVideo.findUnique.mockResolvedValue(data);
  await service.event(event);
  await service.event({ ...event, status: 'FAILED' });
  expect(db.storeVideo.updateMany).toHaveBeenCalledTimes(1);
});
it('confirma un huérfano aunque esté ocupado y vuelve a borrar por id', async () => {
  const { db, service, cleanup } = setup();
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response(null, { status: 204 }));
  expect(await service.event(event)).toEqual({ ok: true });
  expect(db.videoDeletion.upsert).toHaveBeenCalled();
  expect(db.storeVideo.deleteMany).not.toHaveBeenCalled();
  db.videoDeletion.findMany.mockResolvedValue([{ id }]);
  await cleanup.sweep();
  expect(fetcher).toHaveBeenCalledTimes(2);
  const [url, opts] = fetcher.mock.calls[1],
    headers = opts!.headers as Record<string, string>;
  expect(url).toBe(base + '/videos-api/v1/videos/' + id);
  expect(opts!.method).toBe('DELETE');
  expect(headers['x-lives-signature']).toBe(
    signLivesBody('secret', headers['x-lives-timestamp'], ''),
  );
  expect(db.videoDeletion.deleteMany).toHaveBeenCalledWith({ where: { id } });
});
it('entrega al chat y solo avisa una vez del fallo al autor', async () => {
  const { db, chat, gateway, hub, service } = setup();
  db.chatVideo.findUnique.mockResolvedValue({
    status: 'UPLOADING',
    userId: 'u',
    sessionId: 's',
  });
  await service.event({ ...event, purpose: 'CHAT' });
  expect(chat.saveVideo).toHaveBeenCalledWith(
    's',
    'u',
    expect.objectContaining({ type: 'video', url: event.videoUrl }),
  );
  expect(gateway.publishMessage).toHaveBeenCalledWith('s', { message: {} });
  db.chatVideo.updateMany
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValue({ count: 0 });
  for (let i = 0; i < 2; i++)
    await service.event({
      ...event,
      purpose: 'CHAT',
      status: 'FAILED',
      reason: 'INVALID',
    });
  expect(hub.emitToUser).toHaveBeenCalledTimes(1);
  expect(hub.emitToUser).toHaveBeenCalledWith('u', 'chatVideoFailed', {
    sessionId: 's',
    videoId: id,
    reason: 'INVALID',
  });
});
it('excluye pausadas, suspendidas y bloqueos en ambos sentidos', async () => {
  const { db } = setup();
  db.$queryRaw.mockResolvedValue([{ id: 'p' }]);
  expect(await visibleSeller(db, 'u')).toMatchObject({
    deletedAt: null,
    id: { notIn: ['p'] },
    user: {
      status: 'ACTIVE',
      blocksSent: { none: { blockedId: 'u' } },
      blocksReceived: { none: { blockerId: 'u' } },
    },
  });
  expect(
    videoDto(
      {
        seller: { userId: 'u' },
        _count: { comments: 2 },
        business: { deletedAt: new Date() },
        product: { status: 'PAUSED' },
      } as any,
      'u',
    ),
  ).toMatchObject({
    isOwner: true,
    product: null,
    business: null,
    commentsCount: 2,
  });
});
it('no cuenta al dueño ni duplica anónimos, vistas o likes', async () => {
  const { db, service, redis } = setup();
  db.storeVideo.findFirst = jest
    .fn()
    .mockResolvedValue({ seller: { userId: 'owner' }, viewCount: 9 });
  db.storeVideo.update = jest.fn().mockResolvedValue({ likesCount: 1 });
  expect(await service.interact(id, 'owner', 'view')).toEqual({ viewCount: 9 });
  redis.acquire.mockResolvedValue(false);
  await service.interact(id, undefined, 'view', 1, 'ip');
  expect(db.storeVideo.update).not.toHaveBeenCalled();
  db.storeVideoView = {
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
    updateMany: jest.fn(),
  };
  db.storeVideoLike = {
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  await service.interact(id, 'u', 'view', 500);
  await service.interact(id, 'u', 'like');
  await service.interact(id, 'u', 'unlike');
  await service.interact(id, 'u', 'share');
  expect(db.storeVideo.update.mock.calls.map(([x]) => x.data)).toEqual([
    { viewCount: { increment: 0 } },
    { likesCount: { increment: 0 } },
    { likesCount: { increment: -1 } },
    { sharesCount: { increment: 1 } },
  ]);
});
it('puntúa frescura, afinidad y vistas e intercala tiendas', () => {
  expect(feedScore(24, 1, 1, 1, true, true, true, true)).toBeCloseTo(
    (4 + Math.log2(10)) / 2 + 1,
  );
  expect(feedScore(0, 0, 0, 0, false, false, false, false)).toBe(4);
  const rows = ['a', 'a', 'a', 'b'].map((ownerKey, i) => ({
    ownerKey,
    id: String(i),
    live: i === 1,
    score: 10 - i,
  }));
  expect(mix(rows).map((x) => x.id)).toEqual(['0', '1', '3', '2']);
});
it('alterna following desde el tipo con mayor puntaje', () => {
  const rows = [10, 9, 8, 7].map((score, i) => ({
    id: String(i),
    ownerKey: String(i),
    live: i < 2,
    score,
  }));
  expect(mix(rows).map((x) => x.id)).toEqual(['0', '2', '1', '3']);
});
it('mezcla bloques de 3, 4 y 5 videos y entrega todos los elementos', () => {
  const rows = Array.from({ length: 18 }, (_, i) => ({
    id: String(i),
    ownerKey: String(i),
    live: i >= 13,
    score: 18 - i,
    seen: false,
  }));
  const draws = [0, 0.5, 0.99];
  const mixed = mixForYou(rows, () => draws.shift() ?? 0);
  expect(
    mixed.map((row, i) => (row.live ? i : -1)).filter((i) => i >= 0),
  ).toEqual([3, 8, 14, 16, 17]);
  expect(mixed.map((row) => row.id).sort()).toEqual(
    rows.map((row) => row.id).sort(),
  );
  for (const live of [false, true]) {
    const onlyType = rows.filter((row) => row.live === live);
    expect(mixForYou(onlyType, () => 0)).toEqual(onlyType);
  }
  expect(mixForYou([], () => 0)).toEqual([]);
});
it('ordena lo no visto por puntaje y deja lo visto después, al azar', () => {
  const rows = [
    { id: 'regular', score: 4, seen: false },
    { id: 'popular', score: 8, seen: false },
    { id: 'mejor', score: 9, seen: false },
    { id: 'visto', score: 10, seen: true },
    { id: 'visto2', score: -3, seen: true },
  ].map((row) => ({ ...row, ownerKey: row.id, live: false }));
  const order = (draws: number[]) =>
    mixForYou(rows, () => draws.shift() ?? 0).map((row) => row.id);
  const first = ['mejor', 'popular', 'regular'];
  expect(order([0.9, 0.1])).toEqual([...first, 'visto', 'visto2']);
  expect(order([0.1, 0.9])).toEqual([...first, 'visto2', 'visto']);
});
it('cambia de tienda si hay alternativa y después entrega los restantes', () => {
  const rows = ['a', 'a', 'a', 'a', 'a', 'b'].map((ownerKey, i) => ({
    id: String(i),
    ownerKey,
    live: i === 5,
    score: 6 - i,
    seen: false,
  }));
  const mixed = mixForYou(rows, () => 0);
  expect(mixed.map((row) => row.id)).toEqual(['0', '1', '5', '2', '3', '4']);
});
it('pagina Para ti con la misma instantánea y conserva todo el contenido', async () => {
  const { db, redis } = setup();
  const rows = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    sellerId: 's',
    seller: { userId: 'owner' },
    viewCount: 0,
    likesCount: 0,
    sharesCount: 0,
    _count: { comments: 0 },
  }));
  db.sellerProfile.findMany = jest.fn().mockResolvedValue([{ id: 's' }]);
  db.storeVideo.findMany.mockImplementation(({ where }) =>
    rows.filter((row) => !where.id || where.id.in.includes(row.id)),
  );
  db.live = { findMany: jest.fn().mockResolvedValue([]) };
  const feed = new FeedService(db, {} as never, redis);
  const random = jest.spyOn(Math, 'random').mockReturnValue(0.5);
  const first = await feed.page('foryou', undefined, undefined, 2);
  expect(first.nextCursor).not.toBeNull();
  expect(random).toHaveBeenCalled();
  random.mockClear();
  const rest = await feed.page('foryou', undefined, first.nextCursor!, 3);
  expect(random).not.toHaveBeenCalled();
  expect(
    [...first.items, ...rest.items].map(
      (item) => item.type === 'VIDEO' && item.video.id,
    ),
  ).toEqual(['0', '1', '2', '3', '4']);
  expect(rest.nextCursor).toBeNull();
});
it('reutiliza candidatos, pagina sin repetir y vuelve a comprobar LIVE', async () => {
  const { db, redis } = setup();
  db.sellerProfile.findMany = jest.fn().mockResolvedValue([{ id: 's' }]);
  const lives = ['a', 'b', 'c'].map((id) => ({
    id,
    sellerId: 's',
    viewerCount: 1,
    tags: [],
    title: id,
    categoryId: null,
    products: [],
    seller: { storeName: 'T' },
  }));
  let ended = '';
  db.live = {
    findMany: jest.fn(({ where }) =>
      where.id
        ? lives.filter((x) => where.id.in.includes(x.id) && x.id !== ended)
        : lives,
    ),
  };
  const feed = new FeedService(db, { listView: (x: any) => x } as any, redis);
  await expect(feed.page('following')).rejects.toMatchObject({ status: 401 });
  const first = await feed.page('lives', undefined, undefined, 1);
  ended = 'b';
  const rest = await feed.page('lives', undefined, first.nextCursor!, 5);
  expect([...first.items, ...rest.items].map((x: any) => x.live.id)).toEqual([
    'a',
    'c',
  ]);
  expect(rest.nextCursor).toBeNull();
  await feed.page('lives');
  expect(db.live.findMany).toHaveBeenCalledTimes(4);
  for (const [q] of db.live.findMany.mock.calls)
    expect(q.where.status).toBe('LIVE');
});

it('rechaza referencias ajenas, reserva una subida y oculta el borrado pendiente', async () => {
  const { db, service, cleanup } = setup();
  db.$queryRaw.mockResolvedValue([{ id: 's' }]);
  db.product = { findFirst: jest.fn() };
  db.storeBusiness = { findFirst: jest.fn() };
  await expect(
    service.upload('u', { productId: 'ajeno' }),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    service.upload('u', { businessId: 'ajeno' }),
  ).rejects.toMatchObject({ status: 400 });
  const ticket = await service.upload('u', {
    caption: '<b>Oferta de computadora</b>',
  });
  expect(db.storeVideo.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      sellerId: 's',
      id: ticket.videoId,
      caption: 'Oferta de computadora',
    }),
  });
  const remove = jest.spyOn(cleanup, 'remove').mockResolvedValue(false);
  db.storeVideo.updateMany.mockResolvedValueOnce({ count: 0 });
  await expect(service.remove(id, 'otro')).rejects.toMatchObject({
    status: 404,
  });
  expect(remove).not.toHaveBeenCalled();
  await service.remove(id, 'u');
  expect(db.storeVideo.updateMany).toHaveBeenLastCalledWith({
    where: {
      id,
      OR: [
        { authorType: 'SELLER', seller: { userId: 'u' } },
        { authorType: 'BUYER', authorId: 'u' },
      ],
    },
    data: { deletedAt: expect.any(Date) },
  });
  expect(remove).toHaveBeenCalledWith(id);
});
it('limpia vencidos, fallos y atascos, y recoge archivos de una baja', async () => {
  const { db, cleanup } = setup();
  const remove = jest.spyOn(cleanup, 'remove').mockResolvedValue(true);
  db.chatVideo.findMany.mockResolvedValue([{ id: 'chat' }]);
  db.storeVideo.findMany.mockResolvedValue([
    { id: 'store' },
    { id: 'buyer' },
    { id: 'admin' },
  ]);
  await cleanup.account('u');
  expect(remove).toHaveBeenCalledWith('chat');
  expect(remove).toHaveBeenCalledWith('store');
  expect(remove).toHaveBeenCalledWith('buyer');
  expect(remove).toHaveBeenCalledWith('admin');
  expect(db.storeVideo.findMany).toHaveBeenCalledWith({
    where: { OR: [{ seller: { userId: 'u' } }, { authorId: 'u' }] },
    select: { id: true },
  });
  await cleanup.sweep();
  const [failed, stuck, expired] =
    db.storeVideo.updateMany.mock.calls[0][0].where.OR;
  expect(failed.status).toBe('FAILED');
  expect(+expired.expiresAt.lte - +failed.updatedAt.lt).toBe(24 * hour);
  expect(stuck.status.in).toEqual(['UPLOADING', 'PROCESSING']);
  expect(+expired.expiresAt.lte - +stuck.createdAt.lt).toBe(2 * hour);
  expect(db.storeVideo.updateMany.mock.calls[0][0].where.OR).toContainEqual({
    author: { deletedAt: { not: null } },
  });
});
it('pagina listas por lote y solo muestra los fallos al autor o al administrador', async () => {
  const { db, service } = setup();
  const rows = Array.from({ length: 11 }, (_, i) => ({
    id: String(i),
    sellerId: 's',
    authorType: 'SELLER',
    seller: { userId: 'u' },
    failReason: 'INVALID',
    _count: { comments: 1 },
  }));
  db.storeVideo.findMany.mockResolvedValue(rows);
  db.storeFollow = { findMany: jest.fn().mockResolvedValue([]) };
  db.storeVideoLike = { findMany: jest.fn().mockResolvedValue([]) };
  const mine = await service.list('u', 'mine');
  expect(mine.nextCursor).toBe('9');
  expect(mine.items[0].failReason).toBe('INVALID');
  expect(mine.items[0].commentsCount).toBe(1);
  expect(db.storeVideo.findMany.mock.calls[0][0].where.OR).toEqual([
    { authorType: 'SELLER', seller: { userId: 'u', deletedAt: null } },
    { authorType: 'BUYER', authorId: 'u' },
  ]);
  expect(
    (await service.list('u', 'admin', undefined, undefined, 'SELLER')).items,
  ).toHaveLength(11);
  expect(db.storeVideo.findMany.mock.calls[1][0].where.authorType).toBe(
    'SELLER',
  );
  expect(await service.detail('0')).not.toHaveProperty('failReason');
  expect(db.storeVideo.findMany.mock.calls[2][0].where).toMatchObject({
    id: '0',
    status: 'READY',
    deletedAt: null,
    expiresAt: { gt: expect.any(Date) },
  });
});
it('filtra seguidas y mantiene un numero fijo de consultas al cambiar el limite', async () => {
  const { db, redis } = setup();
  const publishedAt = new Date();
  const rows = ['a', 'b', 'c'].map((sellerId) => ({
    id: sellerId,
    sellerId,
    seller: { userId: sellerId },
    authorType: 'SELLER',
    viewCount: 1,
    likesCount: 0,
    sharesCount: 0,
    _count: { comments: 0 },
    publishedAt,
  }));
  db.sellerProfile.findMany = jest.fn().mockResolvedValue(rows);
  db.storeVideo.findMany.mockImplementation(({ where }) =>
    rows.filter((v) => !where.id || where.id.in.includes(v.id)),
  );
  const many = () => ({ findMany: jest.fn().mockResolvedValue([]) });
  db.live = many();
  db.chatSession = many();
  db.storeVideoView = many();
  db.liveReminder = many();
  db.storeVideoLike = many();
  db.storeFollow = {
    findMany: jest
      .fn()
      .mockResolvedValue([{ sellerId: 'a' }, { sellerId: 'b' }]),
  };
  const feed = new FeedService(
    db,
    {
      recommendationSignals: async () => ({
        following: ['a', 'b'],
        categories: [],
        searches: [],
      }),
    } as any,
    redis,
  );
  const result = await feed.page('following', 'u', undefined, 50);
  expect(result.items.map((x: any) => x.video.id)).toEqual(['a', 'b']);
  await feed.page('following', 'u', undefined, 1);
  for (const model of [
    db.storeVideoLike,
    db.storeFollow,
    db.liveReminder,
    db.storeVideoView,
    db.chatSession,
    db.sellerProfile,
  ])
    expect(model.findMany).toHaveBeenCalledTimes(2);
  expect(db.storeVideo.findMany).toHaveBeenCalledTimes(3);
  expect(db.live.findMany).toHaveBeenCalledTimes(3);
});

const buyerVideo = {
  id: 'buyer-video',
  sellerId: null,
  seller: null,
  authorType: 'BUYER',
  authorId: 'buyer',
  author: {
    displayName: null,
    email: 'ana.lopez@example.com',
    profilePictureUrl: 'https://example.com/ana.jpg',
  },
  viewCount: 0,
  likesCount: 0,
  sharesCount: 0,
  _count: { comments: 3 },
};
const adminVideo = {
  ...buyerVideo,
  id: 'admin-video',
  authorType: 'ADMIN',
  authorId: 'admin',
};

it('aplica visibilidad al detalle y a las interacciones de compradores', async () => {
  const { db, service } = setup();
  db.storeVideo.findMany
    .mockResolvedValueOnce([])
    .mockResolvedValue([buyerVideo]);
  db.storeFollow = { findMany: jest.fn().mockResolvedValue([]) };
  db.storeVideoLike = { findMany: jest.fn().mockResolvedValue([]) };
  db.userFollow = { findMany: jest.fn().mockResolvedValue([{ followedId: 'buyer' }]) };
  const buyerVisibility = {
    authorType: 'BUYER',
    author: {
      status: 'ACTIVE',
      deletedAt: null,
      blocksSent: { none: { blockedId: 'viewer' } },
      blocksReceived: { none: { blockerId: 'viewer' } },
    },
  };
  await expect(service.detail(id, 'viewer', true)).rejects.toMatchObject({
    status: 404,
  });
  expect(db.storeVideo.findMany.mock.calls[0][0].where.OR).toEqual(
    expect.arrayContaining([buyerVisibility, { authorType: 'ADMIN' }]),
  );
  await expect(service.detail(id, 'viewer')).rejects.toMatchObject({
    status: 404,
    response: {
      message: 'Actualiza Jast para ver este video',
    },
  });
  await expect(service.detail(id, 'viewer', true)).resolves.toMatchObject({
    authorType: 'BUYER',
    seller: null,
    commentsCount: 3,
    author: {
      userId: 'buyer',
      name: 'Ana Lopez',
      avatarUrl: buyerVideo.author.profilePictureUrl,
      isFollowing: true,
    },
  });
  db.storeVideo.findFirst = jest.fn().mockResolvedValue(null);
  await expect(service.interact(id, 'viewer', 'share')).rejects.toMatchObject({
    status: 404,
  });
  expect(db.storeVideo.findFirst.mock.calls[0][0].where.OR).toContainEqual(
    buyerVisibility,
  );
  db.storeVideo.findFirst.mockResolvedValue(buyerVideo);
  await expect(service.interact(id, 'buyer', 'view')).resolves.toEqual({
    viewCount: 0,
  });
});

it('incluye los videos propios de comprador en mine y permite borrarlos', async () => {
  const { db, service, cleanup } = setup();
  jest.spyOn(cleanup, 'remove').mockResolvedValue(true);
  db.storeVideo.findMany.mockResolvedValue([buyerVideo]);
  db.storeFollow = { findMany: jest.fn().mockResolvedValue([]) };
  db.storeVideoLike = { findMany: jest.fn().mockResolvedValue([]) };
  db.userFollow = { findMany: jest.fn().mockResolvedValue([]) };
  await expect(service.list('buyer', 'mine')).resolves.toMatchObject({
    items: [{ id: buyerVideo.id, isOwner: true }],
  });
  expect(db.storeVideo.findMany.mock.calls[0][0].where.OR).toContainEqual({
    authorType: 'BUYER',
    authorId: 'buyer',
  });
  await expect(service.remove(buyerVideo.id, 'buyer')).resolves.toEqual({
    deleted: true,
  });
  expect(db.storeVideo.updateMany.mock.calls[0][0].where.OR).toContainEqual({
    authorType: 'BUYER',
    authorId: 'buyer',
  });
  expect(cleanup.remove).toHaveBeenCalledWith(buyerVideo.id);
});

it('mezcla los autores solo con authors=all y conserva la modalidad en el cursor', async () => {
  const { db, redis } = setup();
  const seller = {
    ...buyerVideo,
    id: 'seller-video',
    authorType: 'SELLER',
    sellerId: 's',
    seller: { userId: 'owner' },
  };
  const rows = [seller, buyerVideo, adminVideo];
  db.sellerProfile.findMany = jest.fn().mockResolvedValue([{ id: 's' }]);
  db.live = { findMany: jest.fn().mockResolvedValue([]) };
  db.storeVideo.findMany.mockImplementation(({ where }) => {
    if (!where.id) return where.OR ? [buyerVideo, adminVideo] : rows;
    return rows.filter(
      (row) => where.id.in.includes(row.id) && (!where.seller || row.sellerId),
    );
  });
  const feed = new FeedService(db, {} as never, redis);
  const types = (items: any[]) =>
    items.map(({ video }) => video.authorType).sort();
  const legacy = await feed.page('foryou');
  expect(types(legacy.items)).toEqual(['SELLER']);
  const first = await feed.page('foryou', undefined, undefined, 1, 'all');
  expect(first.nextCursor).toBeTruthy();
  await expect(
    feed.page('foryou', undefined, first.nextCursor!),
  ).rejects.toMatchObject({ status: 400 });
  const rest = await feed.page(
    'foryou',
    undefined,
    first.nextCursor!,
    10,
    'all',
  );
  expect(types([...first.items, ...rest.items])).toEqual([
    'ADMIN',
    'BUYER',
    'SELLER',
  ]);
  expect([...first.items, ...rest.items]).toContainEqual({
    type: 'VIDEO',
    video: expect.objectContaining({
      authorType: 'ADMIN',
      commentsCount: 3,
      seller: null,
      author: { userId: null, name: 'Jast', avatarUrl: null, isFollowing: false },
    }),
  });
});

it('incluye personas seguidas solo en following con authors=all y revalida al avanzar', async () => {
  const { db, redis } = setup();
  const seller = {
    ...buyerVideo, id: 'seller-video', authorType: 'SELLER', sellerId: 's',
    seller: { userId: 'owner' }, viewCount: 100,
  };
  const secondBuyerVideo = { ...buyerVideo, id: 'second-buyer-video' };
  const otherBuyer = { ...buyerVideo, id: 'other-video', authorId: 'other' };
  const all = [seller, buyerVideo, secondBuyerVideo, otherBuyer, adminVideo];
  db.storeVideo.findMany.mockImplementation(({ where }) => {
    if (where.id) return all.filter(({ id }) => where.id.in.includes(id));
    return where.authorType === 'BUYER' ? [buyerVideo, secondBuyerVideo] : all;
  });
  const many = () => ({ findMany: jest.fn().mockResolvedValue([]) });
  db.sellerProfile.findMany = jest.fn().mockResolvedValue([{ id: 's' }]);
  db.live = many();
  db.chatSession = many();
  db.storeVideoView = many();
  db.liveReminder = many();
  db.storeVideoLike = many();
  db.storeFollow = { findMany: jest.fn().mockResolvedValue([{ sellerId: 's' }]) };
  db.userFollow = {
    findMany: jest.fn().mockResolvedValue([{ followedId: 'buyer' }]),
  };
  const feed = new FeedService(db, {
    recommendationSignals: async () => ({ following: ['s'], categories: [], searches: [] }),
  } as never, redis);

  const legacy = await feed.page('following', 'viewer');
  expect(legacy.items).toMatchObject([{ video: { id: seller.id, author: { isFollowing: true }, seller: { isFollowing: true } } }]);
  expect(db.userFollow.findMany).not.toHaveBeenCalled();
  const current = await feed.page('following', 'viewer', undefined, 50, 'all');
  expect(current.items).toMatchObject([seller, buyerVideo, secondBuyerVideo].map(({ id }) => (
    { video: { id, author: { isFollowing: true } } }
  )));
  expect(db.userFollow.findMany).toHaveBeenCalledTimes(1);
  expect(db.storeVideo.findMany.mock.calls).toContainEqual([expect.objectContaining({
    where: expect.objectContaining({
      authorType: 'BUYER',
      status: 'READY',
      expiresAt: { gt: expect.any(Date) },
      author: { followsReceived: { some: expect.objectContaining({
        followerId: 'viewer',
        followed: {
          status: 'ACTIVE', deletedAt: null,
          blocksSent: { none: { blockedId: 'viewer' } },
          blocksReceived: { none: { blockerId: 'viewer' } },
          sellerProfile: { isNot: { deletedAt: null } },
        },
      }) } },
    }),
  })]);
  const first = await feed.page('following', 'viewer', undefined, 1, 'all');
  expect(first.nextCursor).toBeTruthy();
  db.userFollow.findMany.mockResolvedValue([]);
  await expect(feed.page('following', 'viewer', first.nextCursor!, 10, 'all'))
    .resolves.toEqual({ items: [], nextCursor: null });
});
