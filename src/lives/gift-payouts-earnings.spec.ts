import { Prisma } from '@prisma/client';
import { PAID_STATUSES } from '../orders/checkout.service';
import { GiftPayoutsService, GIFT_PAYOUT_HOLD_HOURS } from './gift-payouts.service';

describe('GiftPayoutsService earnings', () => {
  const now = new Date('2026-11-20T13:00:00.000Z');
  const decimal = (value: number) => new Prisma.Decimal(value);
  const gift = (amount: number, eligibleAt: number) => ({
    sellerAmount: decimal(amount),
    createdAt: new Date(eligibleAt - GIFT_PAYOUT_HOLD_HOURS * 60 * 60_000),
    coinsTotal: 10,
  });
  const prisma = {
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    sellerProfile: { findUnique: jest.fn() },
    liveGift: { findMany: jest.fn(), groupBy: jest.fn() },
    liveGiftPayout: { groupBy: jest.fn(), findMany: jest.fn() },
    orderTicket: { groupBy: jest.fn() },
    live: { findMany: jest.fn() },
  };
  const service = new GiftPayoutsService(prisma as never, {} as never);

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: now });
    prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'seller-1', accountNumber: 'bank' });
    prisma.liveGift.findMany.mockResolvedValue([]);
    prisma.liveGift.groupBy.mockResolvedValue([]);
    prisma.liveGiftPayout.groupBy.mockResolvedValue([]);
    prisma.liveGiftPayout.findMany.mockResolvedValue([]);
    prisma.orderTicket.groupBy.mockResolvedValue([]);
  });

  afterEach(() => jest.useRealTimers());

  it.each([[0, 1000, true], [1, 500, false]])('applies the hold at offset %i ms', async (offset, available, canWithdraw) => {
    prisma.liveGift.findMany.mockResolvedValue([
      gift(500, now.getTime() - 86_400_000),
      gift(500, now.getTime() + offset),
    ]);
    const result = await service.earnings('user-1');
    expect(result).toMatchObject({
      available: decimal(available),
      minimumBs: 1000,
      canWithdraw,
      missingBs: decimal(1000 - available),
      pending: { amount: decimal(1000), coins: 20, gifts: 2 },
    });
    expect(result).not.toHaveProperty('nextPayoutAt');
  });

  it('groups gross, platform and net gift earnings by live and limits payouts', async () => {
    prisma.liveGift.groupBy.mockResolvedValue([
      { liveId: 'live-1', _sum: { amount: decimal(2000), platformAmount: decimal(1000), sellerAmount: decimal(1000) } },
    ]);
    prisma.live.findMany.mockResolvedValue([{ id: 'live-1', title: 'Live de la tienda' }]);
    prisma.liveGiftPayout.findMany.mockResolvedValue([
      { id: 'p1', amount: decimal(1000), status: 'PAID', createdAt: now },
    ]);
    expect(await service.earnings('user-1')).toMatchObject({
      byLive: [{ liveId: 'live-1', title: 'Live de la tienda', grossBs: decimal(2000), platformBs: decimal(1000), netBs: decimal(1000) }],
      payouts: [{ id: 'p1', amount: decimal(1000), status: 'PAID', createdAt: now }],
    });
    expect(prisma.liveGiftPayout.findMany).toHaveBeenCalledWith({
      where: { sellerId: 'seller-1' }, orderBy: { createdAt: 'desc' }, take: 20,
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
