import { settingKeys } from '../config/app-settings';
import {
  assertLiveEligibility,
  liveFollowerRequirement,
} from './live-eligibility';
import { LivesService } from './lives.service';

const seller = { id: 'store', userId: 'owner', followersCount: 0 };

function setup(exemptSellers: unknown, canSell = true, minimum = 50) {
  return {
    appSetting: {
      findUnique: jest.fn(({ where }: { where: { key: string } }) => ({
        value:
          where.key === settingKeys.liveFollowersExemptSellers
            ? exemptSellers
            : minimum,
      })),
    },
    sellerProfile: { findUnique: jest.fn().mockResolvedValue(seller) },
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue({ canSell }) },
  };
}

describe('elegibilidad para hacer lives', () => {
  it('permite a una tienda exenta hacer lives con cero seguidores', async () => {
    const prisma = setup([seller.id]);
    await expect(
      assertLiveEligibility(prisma as never, seller.id, 0),
    ).resolves.toBeUndefined();
  });

  it('devuelve el mínimo global y el conteo en el 403 de una tienda no exenta', async () => {
    const prisma = setup(['other-store'], true, 75);
    await expect(
      assertLiveEligibility(prisma as never, seller.id, 12),
    ).rejects.toMatchObject({
      status: 403,
      response: { followersCount: 12, required: 75 },
    });
  });

  it('con mínimo global 0 cualquier tienda hace lives sin seguidores', async () => {
    const prisma = setup([], true, 0);
    await expect(
      assertLiveEligibility(prisma as never, seller.id, 0),
    ).resolves.toBeUndefined();
    await expect(
      liveFollowerRequirement(prisma as never, seller.id, 0),
    ).resolves.toMatchObject({ required: 0, exempt: false });
  });

  it('exige una suscripción vigente aunque la tienda esté exenta', async () => {
    const prisma = setup([seller.id], false);
    await expect(
      assertLiveEligibility(prisma as never, seller.id, 0),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'SUBSCRIPTION_REQUIRED', canSell: false },
    });
  });

  it.each([
    { value: seller.id },
    { value: [seller.id, 1] },
    { value: undefined },
  ])(
    'trata una lista ausente o inválida ($value) como vacía',
    async ({ value }) => {
      const prisma = setup(value);
      await expect(
        liveFollowerRequirement(prisma as never, seller.id, 0),
      ).resolves.toEqual({
        followersCount: 0,
        required: 50,
        canSell: true,
        exempt: false,
      });
    },
  );

  it('devuelve el conteo de la tienda del usuario y el requisito cero para una exenta', async () => {
    const prisma = setup([seller.id]);
    prisma.sellerProfile.findUnique.mockResolvedValue({
      ...seller,
      followersCount: 12,
    });
    const service = new LivesService(prisma as never, {} as never);

    await expect(service.eligibility(seller.userId)).resolves.toEqual({
      followersCount: 12,
      required: 0,
      canSell: true,
    });
    expect(prisma.sellerProfile.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: seller.userId } }),
    );
  });
});
