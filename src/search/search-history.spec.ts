import { SearchHistoryService } from './search-history.service';

it('guarda la búsqueda autenticada después de devolver el control al llamador', async () => {
  const prisma = { searchQuery: { create: jest.fn().mockResolvedValue({}) } };
  const redis = { deleteKey: jest.fn().mockResolvedValue(undefined) };
  const history = new SearchHistoryService(prisma as never, redis as never);
  history.record(null, 'ignorada');
  history.record('buyer', '  Zapatillas NIKE  ', 'category');
  expect(prisma.searchQuery.create).not.toHaveBeenCalled();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(prisma.searchQuery.create).toHaveBeenCalledTimes(1);
  expect(prisma.searchQuery.create).toHaveBeenCalledWith({
    data: { userId: 'buyer', query: 'Zapatillas NIKE', terms: ['zapatilla', 'nike'], categoryId: 'category' },
  });
  expect(redis.deleteKey).toHaveBeenCalledWith('reco:signals:buyer');
});

