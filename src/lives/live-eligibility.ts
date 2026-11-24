import { ForbiddenException } from '@nestjs/common';
import { positiveNumber, readSetting, settingKeys } from '../config/app-settings';
import { resolveSellerTerms } from '../plans/commission.util';
import { PrismaService } from '../prisma/prisma.service';

export async function assertLiveEligibility(prisma: PrismaService, sellerId: string, followersCount: number, reconnecting = false) {
  const required = positiveNumber(await readSetting(prisma, settingKeys.liveMinFollowers), 50);
  if (!reconnecting && !(await resolveSellerTerms(prisma, sellerId)).canSell) {
    throw new ForbiddenException({
      code: 'SUBSCRIPTION_REQUIRED',
      message: 'Para hacer lives necesitas tu plan al día. Págalo desde "Mi plan".',
      canSell: false,
      followersCount,
      required,
    });
  }
  if (followersCount < required) {
    throw new ForbiddenException({ message: `Necesitas ${required} seguidores para hacer lives`, followersCount, required });
  }
}

