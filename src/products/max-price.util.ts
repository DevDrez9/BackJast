import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { positiveNumber, readSetting, settingKeys } from '../config/app-settings';
import { PrismaService } from '../prisma/prisma.service';

export async function assertProductPrices(prisma: PrismaService, prices: (Prisma.Decimal.Value | null | undefined)[]) {
  if (!prices.some((price) => price != null)) return;
  const maximum = positiveNumber(await readSetting(prisma, settingKeys.maxProductPrice), 30000);
  if (prices.some((price) => price != null && new Prisma.Decimal(price).gt(maximum))) {
    const formatted = new Intl.NumberFormat('de-DE').format(maximum);
    throw new BadRequestException(`El precio máximo por producto es ${formatted} Bs`);
  }
}
