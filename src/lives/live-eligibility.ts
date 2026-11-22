import { ForbiddenException } from '@nestjs/common';
import { positiveNumber, readSetting, settingKeys } from '../config/app-settings';
import { PrismaService } from '../prisma/prisma.service';

export async function assertLiveEligibility(prisma: PrismaService, followersCount: number) {
  const required = positiveNumber(await readSetting(prisma, settingKeys.liveMinFollowers), 50);
  if (followersCount < required) {
    throw new ForbiddenException({ message: `Necesitas ${required} seguidores para hacer lives`, followersCount, required });
  }
}

