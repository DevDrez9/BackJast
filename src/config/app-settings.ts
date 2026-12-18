import { PrismaService } from '../prisma/prisma.service';

export const settingKeys = {
  marketplaceDirectBuy: 'orders.marketplaceDirectBuy',
  saleOfferTtlHours: 'chat.saleOfferTtlHours',
  sellerIdentityRequired: 'sellers.identityRequired',
  productMeasurementsRequired: 'products.measurementsRequired',
  liveMinFollowers: 'lives.minFollowers',
  liveFollowersExemptSellers: 'lives.followersExemptSellers',
  maxProductPrice: 'products.maxPrice',
  serviceFeeTiers: 'orders.serviceFeeTiers',
  qrTtlMinutes: 'payments.qrTtlMinutes',
  giftPayoutMinBs: 'lives.giftPayoutMinBs',
} as const;

export const DEFAULT_QR_TTL = { checkout: 5, coins: 10, featured: 10, subscription: 10 };

export async function readSetting(prisma: PrismaService, key: string) {
  return (await prisma.appSetting?.findUnique({ where: { key } }))?.value;
}

export async function isSellerIdentityRequired(prisma: PrismaService): Promise<boolean> {
  return (await readSetting(prisma, settingKeys.sellerIdentityRequired)) === true;
}

export async function isProductMeasurementsRequired(prisma: PrismaService): Promise<boolean> {
  return (await readSetting(prisma, settingKeys.productMeasurementsRequired)) === true;
}

/** Como positiveNumber pero acepta 0 (p.ej. mínimo de seguidores para lives: 0 = sin mínimo). */
export function nonNegativeNumber(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function positiveNumber(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}
