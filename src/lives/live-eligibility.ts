import { ForbiddenException } from '@nestjs/common';
import {
  nonNegativeNumber,
  readSetting,
  settingKeys,
} from '../config/app-settings';
import { resolveSellerTerms } from '../plans/commission.util';
import { PrismaService } from '../prisma/prisma.service';

export async function liveFollowerRequirement(
  prisma: PrismaService,
  sellerId: string,
  followersCount: number,
) {
  const [minimum, exemptSellers] = await Promise.all([
    readSetting(prisma, settingKeys.liveMinFollowers),
    readSetting(prisma, settingKeys.liveFollowersExemptSellers),
  ]);
  const exempt =
    Array.isArray(exemptSellers) &&
    exemptSellers.every((id) => typeof id === 'string') &&
    exemptSellers.includes(sellerId);
  const required = exempt ? 0 : nonNegativeNumber(minimum, 50);
  const { canSell } = await resolveSellerTerms(prisma, sellerId);
  return { followersCount, required, canSell, exempt };
}

export async function assertLiveEligibility(
  prisma: PrismaService,
  sellerId: string,
  followersCount: number,
) {
  const { required, canSell, exempt } = await liveFollowerRequirement(
    prisma,
    sellerId,
    followersCount,
  );
  if (!canSell) {
    throw new ForbiddenException({
      code: 'SUBSCRIPTION_REQUIRED',
      message:
        'Para hacer lives necesitas tu plan al día. Págalo desde "Mi plan".',
      canSell: false,
      followersCount,
      required,
    });
  }
  if (!exempt && followersCount < required) {
    throw new ForbiddenException({
      message: `Necesitas ${required} seguidores para hacer lives`,
      followersCount,
      required,
    });
  }
}
