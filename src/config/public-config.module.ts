import { Public } from '../common/decorators/public.decorator';
import { Controller, Get, Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_QR_TTL, positiveNumber, readSetting, settingKeys } from './app-settings';
import { isDeliveryEnabled } from './delivery-enabled.guard';
import { readServiceFeeTiers } from '../orders/service-fee.util';

@Controller('config')
export class PublicConfigController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async getConfig() {
    const [followers, price, tiers, ttl, payout] = await Promise.all([
      readSetting(this.prisma, settingKeys.liveMinFollowers),
      readSetting(this.prisma, settingKeys.maxProductPrice),
      readServiceFeeTiers(this.prisma),
      readSetting(this.prisma, settingKeys.qrTtlMinutes),
      readSetting(this.prisma, settingKeys.giftPayoutMinBs),
    ]);
    const configuredTtl = ttl && typeof ttl === 'object' && !Array.isArray(ttl) ? ttl : {};
    return {
      deliveryEnabled: isDeliveryEnabled(),
      liveMinFollowers: positiveNumber(followers, 50),
      maxProductPrice: positiveNumber(price, 30000),
      serviceFeeTiers: tiers,
      qrTtlMinutes: {
        checkout: positiveNumber(configuredTtl.checkout, DEFAULT_QR_TTL.checkout),
        coins: positiveNumber(configuredTtl.coins, DEFAULT_QR_TTL.coins),
        featured: positiveNumber(configuredTtl.featured, DEFAULT_QR_TTL.featured),
        subscription: positiveNumber(configuredTtl.subscription, DEFAULT_QR_TTL.subscription),
      },
      giftPayoutMinBs: positiveNumber(payout, 1000),
    };
  }
}

@Module({ controllers: [PublicConfigController] })
export class PublicConfigModule {}
