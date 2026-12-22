import { VideosService, visibleSeller, videoDto } from './videos.service';
import { VideoCleanup, uploadTicket, hour, VideoEvent } from './video-media';
import { FeedService, feedScore, mix } from './feed.service';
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
    sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's' }) },
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn().mockResolvedValue([]),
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
it.each(['STORE', 'CHAT'] as const)('firma los límites de %s', (purpose) => {
  const t = uploadTicket('u', purpose),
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
    maxBytes: (purpose === 'STORE' ? 300 : 80) * 1024 ** 2,
    maxDurationMs: purpose === 'STORE' ? 30000 : 15000,
  });
  expect(c.exp - c.iat).toBe(1800);
  expect(t.uploadUrl).toBe(base + '/videos-api/v1/uploads/' + t.videoId);
});
it('filtra texto y bloquea la tienda antes de contar', async () => {
  const { db, service } = setup();
  await expect(
    service.upload('u', { caption: 'https://example.com' }),
  ).rejects.toMatchObject({ status: 400 });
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
    c = new VideosController(service, {} as never);
  const req: any = { rawBody: Buffer.from(JSON.stringify(event)) },
    ts = String(Math.floor(Date.now() / 1000));
  expect(() => c.event(req, ts, 'bad', event)).toThrow();
  db.storeVideo.findUnique.mockResolvedValue({ status: 'UPLOADING' });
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
        business: { deletedAt: new Date() },
        product: { status: 'PAUSED' },
      } as any,
      'u',
    ),
  ).toMatchObject({ isOwner: true, product: null, business: null });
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
  const rows = ['a', 'a', 'a', 'b'].map((sellerId, i) => ({
    sellerId,
    id: String(i),
    live: i === 1,
    score: 10 - i,
  }));
  expect(mix(rows).map((x) => x.id)).toEqual(['0', '1', '3', '2']);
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
  const ticket = await service.upload('u', { caption: '<b>Oferta</b>' });
  expect(db.storeVideo.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      sellerId: 's',
      id: ticket.videoId,
      caption: 'Oferta',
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
    where: { id, seller: { userId: 'u' } },
    data: { deletedAt: expect.any(Date) },
  });
  expect(remove).toHaveBeenCalledWith(id);
});
it('limpia vencidos, fallos y atascos, y recoge archivos de una baja', async () => {
  const { db, cleanup } = setup();
  const remove = jest.spyOn(cleanup, 'remove').mockResolvedValue(true);
  db.chatVideo.findMany.mockResolvedValue([{ id: 'chat' }]);
  db.storeVideo.findMany.mockResolvedValue([{ id: 'store' }]);
  await cleanup.account('u');
  expect(remove).toHaveBeenCalledWith('chat');
  expect(remove).toHaveBeenCalledWith('store');
  await cleanup.sweep();
  const [failed, stuck, expired] =
    db.storeVideo.updateMany.mock.calls[0][0].where.OR;
  expect(failed.status).toBe('FAILED');
  expect(+expired.expiresAt.lte - +failed.updatedAt.lt).toBe(24 * hour);
  expect(stuck.status.in).toEqual(['UPLOADING', 'PROCESSING']);
  expect(+expired.expiresAt.lte - +stuck.createdAt.lt).toBe(2 * hour);
});
it('pagina listas por lote y solo muestra los fallos al autor o al administrador', async () => {
  const { db, service } = setup();
  const rows = Array.from({ length: 11 }, (_, i) => ({
    id: String(i),
    sellerId: 's',
    seller: { userId: 'u' },
    failReason: 'INVALID',
  }));
  db.storeVideo.findMany.mockResolvedValue(rows);
  db.storeFollow = { findMany: jest.fn().mockResolvedValue([]) };
  db.storeVideoLike = { findMany: jest.fn().mockResolvedValue([]) };
  const mine = await service.list('u', 'mine');
  expect(mine.nextCursor).toBe('9');
  expect(mine.items[0].failReason).toBe('INVALID');
  expect(db.storeVideo.findMany.mock.calls[0][0].where.seller.userId).toBe('u');
  expect((await service.list('u', 'admin')).items).toHaveLength(11);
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
  const rows = ['a', 'b', 'c'].map((sellerId) => ({
    id: sellerId,
    sellerId,
    seller: { userId: sellerId },
    viewCount: 1,
    likesCount: 0,
    sharesCount: 0,
    publishedAt: new Date(),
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
