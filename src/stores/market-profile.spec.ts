import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { StoresService } from './stores.service';
import { UpdateStoreProfileDto } from './dto/update-store-profile.dto';
import { LiveWordsDto } from './dto/live-words.dto';
import { LivesClientService } from '../lives/lives-client.service';

function setup() {
  const seller = { id: 's', liveBlockedWords: ['spam'] };
  const update = jest.fn().mockResolvedValue({ categoryLinks: [{ category: { id: 'b', name: 'Ropa' } }] });
  const db = {
    sellerProfile: { findUnique: jest.fn().mockResolvedValue(seller), findFirst: jest.fn().mockResolvedValue(seller), update },
    category: { count: jest.fn().mockResolvedValue(2), findUnique: jest.fn().mockResolvedValue({ id: 'b' }) },
    live: { findMany: jest.fn().mockResolvedValue([{ roomId: 's/1' }]) },
  };
  const rooms = new LivesClientService();
  const request = jest.spyOn(rooms, 'request').mockRejectedValue(new Error('sin conexión'));
  const service = new StoresService(db as never, null!, null!, { del: jest.fn() } as never, undefined, undefined, rooms);
  return { service, update, request };
}

it('reemplaza los rubros en orden y sincroniza el formato anterior', async () => {
  const { service, update } = setup();
  const result = await service.updateStoreProfile('u', { categoryIds: ['b', 'a'] });
  expect(result.categories).toEqual([{ id: 'b', name: 'Ropa' }]);
  expect(update.mock.calls[0][0].data).toMatchObject({ storeCategoryId: 'b', categoryLinks: {
    deleteMany: {}, create: [{ categoryId: 'b', position: 0 }, { categoryId: 'a', position: 1 }],
  } });
  await service.updateStoreProfile('u', { storeCategoryId: 'b' });
  expect(update.mock.calls[1][0].data.categoryLinks.create).toEqual([{ categoryId: 'b', position: 0 }]);
  await expect(service.updateStoreProfile('u', { categoryIds: ['x'] })).rejects.toThrow('Categoría');
});

it('valida los límites y rechaza palabras vacías', () => {
  for (const categoryIds of [[], null, Array(6).fill('x')]) {
    expect(validateSync(plainToInstance(UpdateStoreProfileDto, { categoryIds })).length).toBeGreaterThan(0);
  }
  for (const words of [['  '], ['a'.repeat(41)], Array(101).fill('a')]) {
    expect(validateSync(plainToInstance(LiveWordsDto, { words })).length).toBeGreaterThan(0);
  }
});

it('guarda palabras normalizadas aunque falle la sala', async () => {
  const { service, request, update } = setup();
  expect(await service.liveWords('u')).toEqual({ words: ['spam'] });
  expect(await service.liveWords('u', [' ÁRBOL ', 'árbol'])).toEqual({ words: ['árbol'] });
  expect(update.mock.calls[0][0].data.liveBlockedWords).toEqual(['árbol']);
  expect(request).toHaveBeenCalledWith('POST', '/v1/rooms/s%2F1/blocked-words', { words: ['árbol'] });
});
