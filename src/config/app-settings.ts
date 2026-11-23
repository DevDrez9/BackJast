import { PrismaService } from '../prisma/prisma.service';

export const settingKeys = {
  marketplaceDirectBuy: 'orders.marketplaceDirectBuy',
  saleOfferTtlHours: 'chat.saleOfferTtlHours',
  liveMinFollowers: 'lives.minFollowers',
  maxProductPrice: 'products.maxPrice',
  serviceFeeTiers: 'orders.serviceFeeTiers',
  qrTtlMinutes: 'payments.qrTtlMinutes',
  giftPayoutMinBs: 'lives.giftPayoutMinBs',
} as const;

export const DEFAULT_QR_TTL = { checkout: 5, coins: 10, featured: 10, subscription: 10 };

export async function readSetting(prisma: PrismaService, key: string) {
  return (await prisma.appSetting?.findUnique({ where: { key } }))?.value;
}

export function positiveNumber(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}
