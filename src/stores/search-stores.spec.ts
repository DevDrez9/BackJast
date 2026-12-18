import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { StoresService } from './stores.service';
import { SearchStoresQueryDto } from './dto/search-stores.dto';

describe('Busqueda nacional de tiendas', () => {
  const stores = [
    { id: 'a', storeName: 'Casa Azul', city: 'La Paz', followersCount: 2 },
    { id: 'b', storeName: 'AZUL Casa', city: 'Sucre', followersCount: 100 },
    { id: 'c', storeName: 'Casa Azul Sur', city: 'Tarija', followersCount: 2 },
  ];
  const findMany = jest.fn();
  const groupBy = jest.fn();
  const findUnique = jest.fn();
  const prisma = {
    sellerProfile: { findMany }, review: { groupBy }, appSetting: { findUnique },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'paused' }]),
  };
  const service = new StoresService(prisma as any, null!, null!, null!);

  beforeEach(() => {
    jest.clearAllMocks();
    findUnique.mockResolvedValue({ value: false });
    findMany.mockImplementation(({ where }) => {
      const ids = where.AND.at(-1).id?.in;
      return stores.filter((s) => !ids || ids.includes(s.id));
    });
    groupBy.mockResolvedValue([{ sellerId: 'c', _avg: { rating: 5 }, _count: { _all: 3 } }]);
  });

  it('busca todas las palabras sin distinguir mayusculas ni limitar ciudad y pagina por prefijo y rating', async () => {
    const q = 'cAsA azul';
    const first = await service.searchStores({ q, limit: 2 });
    expect(first.data.map((s) => s.city)).toEqual(['Tarija', 'La Paz']);
    expect(first.nextCursor).toBe(2);
    expect(findMany.mock.calls[0][0].where).toEqual({ AND: [
      { deletedAt: null, user: { status: 'ACTIVE' }, AND: [{ id: { notIn: ['paused'] } }] },
      { storeName: { contains: 'cAsA', mode: 'insensitive' } },
      { storeName: { contains: 'azul', mode: 'insensitive' } },
    ] });
    const last = await service.searchStores({ q, limit: 2, cursor: first.nextCursor! });
    expect(last.data.map((s) => s.city)).toEqual(['Sucre']);
    expect(last.nextCursor).toBeNull();
  });

  it('busca también por rubros secundarios sin exigir nombre', async () => {
    await service.searchStores({ categoryId: 'ropa' });
    expect(findMany.mock.calls[0][0].where.AND.at(-1)).toEqual({
      categoryLinks: { some: { categoryId: 'ropa', category: { deletedAt: null } } },
    });
  });

  it('excluye tiendas sin aprobar cuando se exige KYC', async () => {
    findUnique.mockResolvedValue({ value: true });
    await service.searchStores({ q: 'Casa' });
    for (const [query] of findMany.mock.calls) {
      expect(query.where.AND[0].kycStatus).toBe('APPROVED');
    }
  });

  it('amplia el ranking si ninguna tienda local llega a tres resenas', async () => {
    findMany.mockResolvedValueOnce([stores[0]]).mockResolvedValueOnce([stores[2]]);
    const result = await service.getTopRatedStores({ city: 'La Paz' });
    expect(result[0].sellerId).toBe('c');
    expect(findMany.mock.calls[1][0].where.city).toBeUndefined();
  });

  it('recorta q y acepta cursor vacio', () => {
    const query = plainToInstance(SearchStoresQueryDto, { q: ' a ', cursor: '' });
    expect(validateSync(query)).toHaveLength(0);
    expect(query).toMatchObject({ q: 'a', cursor: 0 });
  });

  it.each([{}, { q: ' ' }, { q: 'a'.repeat(61) }, { q: 'a', limit: 51 }, { q: 'a', cursor: -1 }])(
    'rechaza %j', (query) => {
      expect(validateSync(plainToInstance(SearchStoresQueryDto, query)).length).toBeGreaterThan(0);
    },
  );
});
