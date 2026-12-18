import { MeiliSearchService } from './meili-search.service';
import { toSearchDocument } from './search-document';

/** Tarea encolada de Meili con waitTask(). */
const task = (status = 'succeeded', error?: string) => {
  const p: any = Promise.resolve({ taskUid: 1 });
  p.waitTask = jest.fn().mockResolvedValue({ status, error: error ? { message: error } : null });
  return p;
};

function setup(over: { primaryKey?: string | null; notFound?: boolean; addStatus?: string } = {}) {
  const index: any = {
    getRawInfo: over.notFound
      ? jest.fn().mockRejectedValue({ cause: { code: 'index_not_found' } })
      : jest.fn().mockResolvedValue({ primaryKey: over.primaryKey === undefined ? 'id' : over.primaryKey }),
    updateSettings: jest.fn(() => task()),
    deleteAllDocuments: jest.fn(() => task()),
    addDocuments: jest.fn(() => task(over.addStatus ?? 'succeeded', over.addStatus === 'failed' ? 'index_primary_key_multiple_candidates_found' : undefined)),
    deleteDocuments: jest.fn(() => task()),
    deleteDocument: jest.fn().mockResolvedValue({}),
    updateDocuments: jest.fn().mockResolvedValue({}),
    getStats: jest.fn().mockResolvedValue({ numberOfDocuments: 2, isIndexing: false }),
    search: jest.fn(),
  };
  const client: any = {
    index: jest.fn(() => index),
    createIndex: jest.fn(() => task()),
    deleteIndex: jest.fn(() => task()),
  };
  const prisma: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
    subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'store' }) },
    product: {
      findMany: jest.fn().mockResolvedValueOnce([
        { id: 'p1', title: 'Falda', description: 'd', price: '10', department: 'LA_PAZ', city: 'La Paz', subcategoryId: 's', sellerId: 'v', publishedAt: null, viewCount: 0, subcategory: { categoryId: 'c', name: 'Faldas', category: { name: 'Ropa' } }, seller: { storeName: 'Moda' } },
        { id: 'p2', title: 'Polera', description: 'd', price: '10', department: 'LA_PAZ', city: 'La Paz', subcategoryId: 's', sellerId: 'v', publishedAt: null, viewCount: 0 },
      ]).mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(2),
      findUnique: jest.fn(),
    },
  };
  const service = new MeiliSearchService(prisma);
  (service as any).client = client;
  return { service, client, index, prisma };
}

describe('MeiliSearchService (fallo B1: índice sin clave primaria)', () => {
  it('usa totales exactos y conserva el desplazamiento entre páginas de un bloque', async () => {
    const { service, index } = setup();
    index.search.mockResolvedValueOnce({ hits: [{ id: 'a' }, { id: 'b' }], totalHits: 3 })
      .mockResolvedValueOnce({ hits: [{ id: 'c' }], totalHits: 3 });
    await expect(service.search('ropa', { exact: true, limit: 2, offset: 1, filter: [] }))
      .resolves.toEqual({ ids: ['b', 'c'], total: 3 });
    expect(index.search.mock.calls[1][1]).toMatchObject({ page: 2, hitsPerPage: 2 });
  });

  it('crea el índice con primaryKey=id si no existe', async () => {
    const { service, client, index } = setup({ notFound: true });
    await service.ensureIndex();
    expect(client.createIndex).toHaveBeenCalledWith('products', { primaryKey: 'id' });
    expect(index.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ filterableAttributes: expect.arrayContaining(['categoryId', 'city']) }));
  });

  it('recrea el índice si existía SIN primaryKey (todas las altas fallaban)', async () => {
    const { service, client } = setup({ primaryKey: null });
    await service.ensureIndex();
    expect(client.deleteIndex).toHaveBeenCalledWith('products');
    expect(client.createIndex).toHaveBeenCalledWith('products', { primaryKey: 'id' });
  });

  it('reindexAll espera las tareas y manda primaryKey=id', async () => {
    const { service, index } = setup();
    const res = await service.reindexAll();
    expect(res.indexed).toBe(2);
    expect(index.deleteAllDocuments).toHaveBeenCalled();
    expect(index.addDocuments).toHaveBeenCalledWith(expect.any(Array), { primaryKey: 'id' });
    expect(index.addDocuments.mock.calls[0][0][0]).toEqual(expect.objectContaining({ id: 'p1', categoryName: 'Ropa', subcategoryName: 'Faldas', storeName: 'Moda' }));
  });

  it('reindexAll lanza si Meili rechaza los documentos (antes fallaba en silencio)', async () => {
    const { service } = setup({ addStatus: 'failed' });
    await expect(service.reindexAll()).rejects.toThrow('index_primary_key_multiple_candidates_found');
  });

  it('retira los documentos de una tienda pausada y los repone al reactivarse', async () => {
    const { service, index, prisma } = setup();
    prisma.subscriptionPlan.findFirst.mockResolvedValue({ canSell: false });
    await service.syncStore('v');
    expect(index.deleteDocuments).toHaveBeenCalledWith({ filter: 'sellerId = "v"' });
    expect(index.addDocuments).not.toHaveBeenCalled();

    prisma.subscriptionPlan.findFirst.mockResolvedValue({ canSell: true });
    await service.syncStore('v');
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { sellerId: 'v', status: 'ACTIVE', deletedAt: null },
    }));
    expect(index.addDocuments).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: 'p1', sellerId: 'v' })]),
      { primaryKey: 'id' },
    );
  });

  it('search devuelve null si Meili falla (el llamador usa Postgres)', async () => {
    const { service, index } = setup();
    index.search.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(service.search('falda', { limit: 5, offset: 0, filter: [] })).resolves.toBeNull();
  });

  it('search devuelve ids y total', async () => {
    const { service, index } = setup();
    index.search.mockResolvedValue({ hits: [{ id: 'p2' }, { id: 'p1' }], estimatedTotalHits: 9 });
    await expect(service.search('falda', { limit: 5, offset: 0, filter: ['city = "La Paz"'], sort: 'recent' })).resolves.toEqual({ ids: ['p2', 'p1'], total: 9 });
    expect(index.search).toHaveBeenCalledWith('falda', expect.objectContaining({ filter: ['city = "La Paz"'], sort: ['publishedAt:desc'] }));
  });

  it('status: índice vacío con productos activos = desincronizado', async () => {
    const { service, index } = setup();
    index.getStats.mockResolvedValue({ numberOfDocuments: 0, isIndexing: false });
    await expect(service.status()).resolves.toEqual(expect.objectContaining({ up: true, documents: 0, expected: 2, inSync: false }));
  });

  it('deshabilitado: no hace nada y status lo dice', async () => {
    const service = new MeiliSearchService({} as any);
    expect(service.enabled).toBe(false);
    await expect(service.search('x', { limit: 1, offset: 0, filter: [] })).resolves.toBeNull();
    await expect(service.status()).resolves.toEqual({ enabled: false });
  });

  it('toSearchDocument incluye nombres de categoría, subcategoría y tienda', () => {
    const doc = toSearchDocument({ id: 'p', title: 't', description: 'd', price: '12.5', department: 'LA_PAZ', city: 'La Paz', subcategoryId: 's', sellerId: 'v', publishedAt: '2026-10-01T00:00:00Z', viewCount: null, subcategory: { categoryId: 'c', name: 'Gatos', category: { name: 'Mascotas' } }, seller: { storeName: 'Pet Andina' } });
    expect(doc).toEqual(expect.objectContaining({ price: 12.5, categoryId: 'c', categoryName: 'Mascotas', subcategoryName: 'Gatos', storeName: 'Pet Andina', viewCount: 0 }));
  });
});
