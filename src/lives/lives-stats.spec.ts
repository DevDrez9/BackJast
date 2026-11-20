import { LiveStatus } from '@prisma/client';
import { LivesService } from './lives.service';

describe('Final live stats', () => {
  it('saves final stats after the seller ends the live and deduplicates the webhook', async () => {
    const live = { id: 'live-1', status: LiveStatus.LIVE, roomId: 'room-1', sellerId: 'seller-1', viewerCount: 5 };
    const prisma = {
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: live.sellerId }) },
      live: {
        findUnique: jest.fn().mockImplementation(async () => ({ ...live })),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          if (where.status !== live.status) return { count: 0 };
          Object.assign(live, data);
          return { count: 1 };
        }),
      },
      liveProduct: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const client = { pushEvent: jest.fn().mockResolvedValue(undefined), endRoom: jest.fn().mockResolvedValue(undefined) };
    const redis = { acquire: jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false) };
    const realtime = { emitToStore: jest.fn() };
    const service = new LivesService(prisma as any, client as any, redis as any, realtime as any);
    jest.spyOn(service, 'detail').mockResolvedValue({} as never);

    await service.end('user-1', live.id, { reason: 'Closed by seller' });
    expect(live).toMatchObject({ status: LiveStatus.ENDED, viewerCount: 0 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();

    const evt = {
      id: 'evt-1', type: 'stream.ended' as const, liveId: live.id, roomId: live.roomId,
      data: { viewerCount: 7, peakViewers: 12, totalViewers: 30, likesCount: 20, commentsCount: 8 },
    };
    expect(await service.handleServiceEvent(evt)).toEqual({ ok: true });
    expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.any(Array), 0, 12, 7, 30, 20, 8, live.id);
    expect(await service.handleServiceEvent(evt)).toEqual({ ok: true, duplicate: true });
    expect(redis.acquire).toHaveBeenNthCalledWith(2, 'lives:evt:evt-1', 24 * 60 * 60_000);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(live).toMatchObject({ status: LiveStatus.ENDED, viewerCount: 0, endedReason: 'Closed by seller' });
    expect(realtime.emitToStore).toHaveBeenCalledTimes(1);
    expect(realtime.emitToStore).toHaveBeenCalledWith(live.sellerId, 'live.ended', { liveId: live.id });
  });
});
