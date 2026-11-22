import { Prisma } from '@prisma/client';
import { readSetting, settingKeys } from '../config/app-settings';
import { PrismaService } from '../prisma/prisma.service';

export interface ServiceFeeTier {
  upTo: number | null;
  fee: number;
}

export const DEFAULT_SERVICE_FEE_TIERS: readonly ServiceFeeTier[] = [
  { upTo: 5000, fee: 2 },
  { upTo: 10000, fee: 5 },
  { upTo: 20000, fee: 10 },
  { upTo: 30000, fee: 20 },
  { upTo: null, fee: 50 },
];

export async function readServiceFeeTiers(prisma: PrismaService): Promise<readonly ServiceFeeTier[]> {
  const value = await readSetting(prisma, settingKeys.serviceFeeTiers);
  if (!Array.isArray(value) || !value.length) return DEFAULT_SERVICE_FEE_TIERS;
  const tiers: ServiceFeeTier[] = [];
  let previous = 0;
  for (const [index, tier] of value.entries()) {
    if (!tier || typeof tier !== 'object' || Array.isArray(tier)) return DEFAULT_SERVICE_FEE_TIERS;
    const { upTo, fee } = tier;
    if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0) return DEFAULT_SERVICE_FEE_TIERS;
    if (index === value.length - 1) {
      if (upTo !== null) return DEFAULT_SERVICE_FEE_TIERS;
    } else {
      if (typeof upTo !== 'number' || !Number.isFinite(upTo) || upTo <= previous) return DEFAULT_SERVICE_FEE_TIERS;
      previous = upTo;
    }
    tiers.push({ upTo: typeof upTo === 'number' ? upTo : null, fee });
  }
  return tiers;
}

export function serviceFeeFor(storeSubtotal: Prisma.Decimal, tiers = DEFAULT_SERVICE_FEE_TIERS): Prisma.Decimal {
  const tier = tiers.find(({ upTo }) => upTo === null || storeSubtotal.lte(upTo));
  return new Prisma.Decimal(tier!.fee).toDecimalPlaces(2);
}

interface FeeLine {
  product: { sellerId: string; seller: { storeName: string } };
  lineTotal: Prisma.Decimal;
  serviceFee: Prisma.Decimal;
}

export function assignStoreServiceFees(items: FeeLine[], tiers = DEFAULT_SERVICE_FEE_TIERS) {
  const groups = new Map<string, { first: FeeLine; itemsAmount: Prisma.Decimal }>();
  for (const item of items) {
    const { sellerId } = item.product;
    const group = groups.get(sellerId);
    item.serviceFee = new Prisma.Decimal(0);
    if (group) group.itemsAmount = group.itemsAmount.add(item.lineTotal);
    else groups.set(sellerId, { first: item, itemsAmount: item.lineTotal });
  }
  return Array.from(groups, ([sellerId, { first, itemsAmount }]) => {
    const serviceFeeAmount = serviceFeeFor(itemsAmount, tiers);
    first.serviceFee = serviceFeeAmount;
    return { sellerId, storeName: first.product.seller.storeName, itemsAmount, serviceFeeAmount };
  });
}
