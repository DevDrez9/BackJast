import { NotFoundException } from '@nestjs/common';
import { DeliveryEnabledGuard } from './delivery-enabled.guard';
import { PublicConfigController } from './public-config.module';

describe('public config and delivery switch', () => {
  const original = process.env.DELIVERY_ENABLED;
  const originalPaymentsEnabled = process.env.PAYMENTS_ENABLED;
  beforeEach(() => {
    delete process.env.DELIVERY_ENABLED;
    delete process.env.PAYMENTS_ENABLED;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.DELIVERY_ENABLED;
    else process.env.DELIVERY_ENABLED = original;
    if (originalPaymentsEnabled === undefined) delete process.env.PAYMENTS_ENABLED;
    else process.env.PAYMENTS_ENABLED = originalPaymentsEnabled;
  });

  it('returns 404 with the public message when delivery is disabled', () => {
    try {
      new DeliveryEnabledGuard().canActivate();
      throw new Error('expected 404');
    } catch (error) {
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getStatus()).toBe(404);
      expect((error as NotFoundException).getResponse()).toEqual({ message: 'Función no disponible' });
    }
  });

  it('expone el WhatsApp configurado o null', async () => {
    const controller = new PublicConfigController({
      appSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    } as never);
    const env = jest.replaceProperty(process, 'env', { ...process.env });
    try {
      delete process.env.SUPPORT_WHATSAPP;
      expect((await controller.getConfig()).supportWhatsapp).toBeNull();
      process.env.SUPPORT_WHATSAPP = '+59170000001';
      expect((await controller.getConfig()).supportWhatsapp).toBe('+59170000001');
    } finally {
      env.restore();
    }
  });

  it('exposes defaults and configured values for GET /config', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    const controller = new PublicConfigController({ appSetting: { findUnique } } as never);
    expect(await controller.getConfig()).toMatchObject({
      deliveryEnabled: false, paymentsEnabled: false, marketplaceDirectBuy: false, liveMinFollowers: 50, maxProductPrice: 30000,
      giftPayoutMinBs: 1000, qrTtlMinutes: { checkout: 5, coins: 10, featured: 10, subscription: 10 },
      serviceFeeTiers: expect.arrayContaining([{ upTo: null, fee: 50 }]),
    });
    process.env.DELIVERY_ENABLED = 'true';
    process.env.PAYMENTS_ENABLED = 'true';
    findUnique.mockImplementation(({ where }: { where: { key: string } }) =>
      Promise.resolve(({ 'products.maxPrice': { value: 20000 }, 'orders.marketplaceDirectBuy': { value: true } })[where.key] ?? null),
    );
    expect(await controller.getConfig()).toMatchObject({ deliveryEnabled: true, paymentsEnabled: true, maxProductPrice: 20000, marketplaceDirectBuy: true });
  });
});

describe('live gifts in public config', () => {
  const original = process.env.LIVE_GIFTS_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.LIVE_GIFTS_ENABLED;
    else process.env.LIVE_GIFTS_ENABLED = original;
  });

  it.each([
    [undefined, false],
    ['false', false],
    ['TRUE', false],
    [' true ', false],
    ['true', true],
  ])('maps %s to %s', async (value, enabled) => {
    if (value === undefined) delete process.env.LIVE_GIFTS_ENABLED;
    else process.env.LIVE_GIFTS_ENABLED = value;
    const findUnique = jest.fn().mockResolvedValue(null);
    const controller = new PublicConfigController({
      appSetting: { findUnique },
    } as never);
    expect(await controller.getConfig()).toMatchObject({
      liveGiftsEnabled: enabled,
    });
  });
});
