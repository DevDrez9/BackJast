import { LivesService } from './lives.service';

jest.mock('../plans/store-availability', () => ({ assertStoreVisible: jest.fn() }));
jest.mock('./live-eligibility', () => ({ assertLiveEligibility: jest.fn() }));

function setup(id: string, photo: string | null, logo: string | null) {
  const seller = { id: 'store', userId: 'owner', logoUrl: logo, storeName: 'Store', liveBlockedWords: ['spam'] };
  const live = { id: 'live', status: 'LIVE', roomId: 'room', sellerId: seller.id, seller };
  const findUnique = jest.fn().mockResolvedValue(seller);
  const prisma = {
    live: { findUnique: jest.fn().mockResolvedValue(live) },
    liveViewer:{upsert:jest.fn()},
    sellerProfile: { findUnique },
    user: { findUnique: jest.fn().mockResolvedValue({ id, displayName: 'Ana', profilePictureUrl: photo }) },
  };
  const client = {
    assertConfigured: jest.fn(),
    createRoom: jest.fn().mockResolvedValue(live),
    token: jest.fn().mockReturnValue({}),
  };
  const service = new LivesService(prisma as never, client as never);
  jest.spyOn(service, 'detail').mockResolvedValue({} as never);
  return { service, client, token: client.token, findUnique };
}

it.each([['logo', 'logo'], [null, null]])('owner with logo %s', async (logo, expected) => {
  const { service, token, client } = setup('owner', 'photo', logo);
  await service.start('owner', 'live');
  expect(client.createRoom).toHaveBeenCalledWith(expect.objectContaining({ blockedWords: ['spam'] }));
  await service.join({ userId: 'owner' }, 'live');
  for (const role of ['PUBLISHER', 'VIEWER']) {
    expect(token).toHaveBeenCalledWith(expect.objectContaining({ role, avatarUrl: expected }));
  }
});

it.each([
  ['photo', 'logo', 'photo'],
  ['photo', null, 'photo'],
  [null, 'logo', null],
  [null, null, null],
])('viewer with photo %s and store logo %s', async (photo, logo, expected) => {
  const { service, token, findUnique } = setup('viewer', photo, 'host-logo');
  findUnique.mockResolvedValue(logo ? { logoUrl: logo } : null);
  await service.join({ userId: 'viewer' }, 'live');
  expect(token).toHaveBeenCalledWith(expect.objectContaining({ role: 'VIEWER', name: 'Ana', avatarUrl: expected }));
  expect(findUnique).not.toHaveBeenCalled();
});
