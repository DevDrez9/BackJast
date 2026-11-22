import { Prisma } from '@prisma/client';
import { PAID_STATUSES } from '../orders/checkout.service';
import { GiftPayoutsService, GIFT_PAYOUT_HOLD_HOURS, GIFT_PAYOUT_MIN_BS } from './gift-payouts.service';

describe('GiftPayoutsService earnings', () => {
  const monday = new Date('2026-11-23T13:00:00.000Z');
  const decimal = (value: number) => new Prisma.Decimal(value);
  const gift = (amount: number, eligibleAt: number) => ({
    sellerAmount: decimal(amount),
    createdAt: new Date(eligibleAt - GIFT_PAYOUT_HOLD_HOURS * 60 * 60_000),
    coinsTotal: 10,
  });
  const prisma = {
    sellerProfile: { findUnique: jest.fn() },
    liveGift: { findMany: jest.fn() },
    liveGiftPayout: { groupBy: jest.fn(), findMany: jest.fn() },
    orderTicket: { groupBy: jest.fn() },
    live: { findMany: jest.fn() },
  };
  const service = new GiftPayoutsService(prisma as never, {} as never);

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: new Date('2026-11-20T13:00:00.000Z') });
    prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'seller-1' });
    prisma.liveGift.findMany.mockResolvedValue([]);
    prisma.liveGiftPayout.groupBy.mockResolvedValue([]);
    prisma.liveGiftPayout.findMany.mockResolvedValue([]);
    prisma.orderTicket.groupBy.mockResolvedValue([]);
  });

  afterEach(() => jest.useRealTimers());

  it.each([
    [0, '2026-11-23T13:00:00.000Z'],
    [1, '2026-11-30T13:00:00.000Z'],
  ])('uses the first Monday when accumulated gifts qualify (offset %i ms)', async (offset, expected) => {
    const half = GIFT_PAYOUT_MIN_BS / 2;
    prisma.liveGift.findMany.mockResolvedValue([
      gift(half, monday.getTime() - 86_400_000),
      gift(half, monday.getTime() + offset),
    ]);

    const result = await service.earnings('user-1');

    expect(result.nextPayoutAt).toBe(expected);
    expect(result.pending).toEqual({ amount: decimal(GIFT_PAYOUT_MIN_BS), coins: 20, gifts: 2 });
    expect(prisma.liveGift.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { sellerId: 'seller-1', payoutId: null },
      orderBy: { createdAt: 'asc' },
    }));
  });

  it('returns a null payout date below the minimum and zero sales with no paid orders', async () => {
    prisma.liveGift.findMany.mockResolvedValue([gift(GIFT_PAYOUT_MIN_BS / 2, monday.getTime())]);
    expect(await service.earnings('user-1')).toMatchObject({
      nextPayoutAt: null,
      sales: { orders: 0, totalBs: decimal(0), byLive: [] },
    });
  });

  it('totals and labels the paid order groups for the seller', async () => {
    prisma.orderTicket.groupBy.mockResolvedValue([
      { liveId: 'live-1', _count: { _all: 2 }, _sum: { totalAmount: decimal(35.1) } },
      { liveId: 'live-2', _count: { _all: 1 }, _sum: { totalAmount: decimal(15.2) } },
    ]);
    prisma.live.findMany.mockResolvedValue([
      { id: 'live-2', title: 'Segundo live' },
      { id: 'live-1', title: 'Primer live' },
    ]);

    const { sales } = await service.earnings('user-1');

    expect(prisma.orderTicket.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      by: ['liveId'],
      where: {
        liveId: { not: null },
        live: { sellerId: 'seller-1' },
        product: { sellerId: 'seller-1' },
        paymentStatus: { in: PAID_STATUSES },
        deletedAt: null,
      },
    }));
    expect(prisma.live.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['live-1', 'live-2'] }, sellerId: 'seller-1' },
      select: { id: true, title: true },
    });
    expect(sales).toEqual({
      orders: 3,
      totalBs: decimal(50.3),
      byLive: [
        { liveId: 'live-1', title: 'Primer live', orders: 2, totalBs: decimal(35.1) },
        { liveId: 'live-2', title: 'Segundo live', orders: 1, totalBs: decimal(15.2) },
      ],
    });
  });
});
