import { ApiOkResponse } from '@nestjs/swagger';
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
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        marketplaceDirectBuy: { type: 'boolean', default: false },
        deliveryEnabled: { type: 'boolean' },
        liveMinFollowers: { type: 'number' },
        maxProductPrice: { type: 'number' },
        giftPayoutMinBs: { type: 'number' },
        serviceFeeTiers: {
          type: 'array',
          items: { type: 'object', properties: { upTo: { type: 'number', nullable: true }, fee: { type: 'number' } } },
        },
        qrTtlMinutes: {
          type: 'object',
          properties: { checkout: { type: 'number' }, coins: { type: 'number' }, featured: { type: 'number' }, subscription: { type: 'number' } },
        },
      },
    },
  })
  async getConfig() {
    const [followers, price, tiers, ttl, payout, directBuy] = await Promise.all([
      readSetting(this.prisma, settingKeys.liveMinFollowers),
      readSetting(this.prisma, settingKeys.maxProductPrice),
      readServiceFeeTiers(this.prisma),
      readSetting(this.prisma, settingKeys.qrTtlMinutes),
      readSetting(this.prisma, settingKeys.giftPayoutMinBs),
      readSetting(this.prisma, settingKeys.marketplaceDirectBuy),
    ]);
    const configuredTtl = ttl && typeof ttl === 'object' && !Array.isArray(ttl) ? ttl : {};
    return {
      marketplaceDirectBuy: directBuy === true,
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
