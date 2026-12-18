import { infer, interestProfile, orderedHits, priorities, marketInterest } from './market-interest';
import { PRODUCTS_INDEX_SETTINGS, toSearchDocument } from '../search/search-document';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SearchProductDto } from './dto/search-product.dto';

it('infiere rubros, subrubros y público con tildes y plurales', () => {
  expect(infer('Ropa: vestidos para niña', [{ id: 'r', name: 'Ropa', subcategories: [{ id: 'v', name: 'Vestido' }] }]))
    .toEqual({ categories: ['r'], subcategories: ['v'], audiences: ['KIDS', 'WOMEN'] });
  expect(infer('varón', []).audiences).toEqual(['MEN']);
});

it('pondera el historial y conserva las preferencias dominantes', () => {
  const profile = interestProfile([
    { signal: { categoryId: 'b', audience: 'MEN' }, weight: 3 },
    { signal: { categoryId: 'a', audience: 'WOMEN' }, weight: 6 },
  ]);
  expect(profile.categories).toEqual(['a', 'b']);
  expect(profile.audiences).toEqual(['WOMEN']);
  expect(priorities(profile)[0].filters[0]).toContain('UNISEX');
});

it('combina compras, búsquedas, favoritos y tiendas seguidas durante cinco minutos', async () => {
  const rows = (data: unknown[]) => ({ findMany: jest.fn().mockResolvedValue(data) });
  const db = {
    category: rows([]), searchQuery: rows([{ query: 'hombre', subcategoryId: 'zapatos' }]),
    favorite: rows([{ product: { subcategory: { categoryId: 'ropa' }, audience: 'MEN' } }]),
    orderTicket: rows([{ product: { subcategory: { categoryId: 'vestidos' }, audience: 'WOMEN' } }]),
    storeFollow: rows([{ seller: { categoryLinks: [{ categoryId: 'moda' }] } }]),
  };
  const redis = { getJson: jest.fn(), setJson: jest.fn() };
  await marketInterest(db as never, redis as never, 'u');
  expect(redis.setJson).toHaveBeenCalledWith('market:signals:u', {
    categories: ['vestidos', 'ropa', 'moda'], subcategories: ['zapatos'], audiences: ['WOMEN'],
  }, 300);
});

it('recupera el perfil de Redis por usuario', async () => {
  const getJson = jest.fn().mockResolvedValue({ categories: ['r'], subcategories: [], audiences: [] });
  expect(await marketInterest(null!, { getJson } as never, 'u')).toHaveLength(2);
  expect(getJson).toHaveBeenCalledWith('market:signals:u');
});

it('pagina entre bloques sin repetir ni descartar el resto', async () => {
  const blocks = priorities({ categories: ['r'], subcategories: [], audiences: [] });
  const search = async ([filter]: string[], skip: number, take: number) => {
    const ids = filter.startsWith('NOT') ? ['c', 'd', 'e'] : ['a', 'b'];
    return { ids: ids.slice(skip, skip + take), total: ids.length };
  };
  expect(await orderedHits(blocks, 0, 3, search)).toEqual({ ids: ['a', 'b', 'c'], total: 5 });
  expect(await orderedHits(blocks, 3, 3, search)).toEqual({ ids: ['d', 'e'], total: 5 });
});

it('valida e indexa el público como filtro', () => {
  expect(validateSync(plainToInstance(SearchProductDto, { audience: 'TODOS' }))).toHaveLength(1);
  expect(PRODUCTS_INDEX_SETTINGS.filterableAttributes).toContain('audience');
  expect(toSearchDocument({ audience: 'MEN' } as never).audience).toBe('MEN');
});
