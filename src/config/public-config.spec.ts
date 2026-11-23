import { NotFoundException } from '@nestjs/common';
import { DeliveryEnabledGuard } from './delivery-enabled.guard';
import { PublicConfigController } from './public-config.module';

describe('public config and delivery switch', () => {
  const original = process.env.DELIVERY_ENABLED;
  beforeEach(() => { delete process.env.DELIVERY_ENABLED; });
  afterEach(() => {
    if (original === undefined) delete process.env.DELIVERY_ENABLED;
    else process.env.DELIVERY_ENABLED = original;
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

  it('exposes defaults and configured values for GET /config', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    const controller = new PublicConfigController({ appSetting: { findUnique } } as never);
    expect(await controller.getConfig()).toMatchObject({
      deliveryEnabled: false, marketplaceDirectBuy: false, liveMinFollowers: 50, maxProductPrice: 30000,
      giftPayoutMinBs: 1000, qrTtlMinutes: { checkout: 5, coins: 10, featured: 10, subscription: 10 },
      serviceFeeTiers: expect.arrayContaining([{ upTo: null, fee: 50 }]),
    });
    process.env.DELIVERY_ENABLED = 'true';
    findUnique.mockImplementation(({ where }: { where: { key: string } }) =>
      Promise.resolve(({ 'products.maxPrice': { value: 20000 }, 'orders.marketplaceDirectBuy': { value: true } })[where.key] ?? null),
    );
    expect(await controller.getConfig()).toMatchObject({ deliveryEnabled: true, maxProductPrice: 20000, marketplaceDirectBuy: true });
  });
});
