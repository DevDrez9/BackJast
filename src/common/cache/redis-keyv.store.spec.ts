import { RedisKeyvStore, deleteRedisKeysByPattern } from './redis-keyv.store';

function fakeRedis() {
  const data = new Map<string, string>();
  return {
    data,
    isReady: true,
    get: jest.fn(async (k: string) => data.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => { data.set(k, v); return 'OK'; }),
    del: jest.fn(async (k: string | string[]) => [k].flat().reduce((n, x) => n + (data.delete(x) ? 1 : 0), 0)),
    exists: jest.fn(async (k: string) => (data.has(k) ? 1 : 0)),
    scan: jest.fn(async (_c: any, o: { MATCH: string }) => {
      const prefix = o.MATCH.replace('*', '');
      return { cursor: 0, keys: [...data.keys()].filter((k) => k.startsWith(prefix)) };
    }),
  };
}

describe('RedisKeyvStore (fallo B2: caché compartida e invalidable)', () => {
  it('guarda con TTL en milisegundos y lee', async () => {
    const r = fakeRedis();
    const store = new RedisKeyvStore(r as any);
    await store.set('cache:categories_all', '{"a":1}', 3600000);
    expect(r.set).toHaveBeenCalledWith('cache:categories_all', '{"a":1}', { PX: 3600000 });
    await expect(store.get('cache:categories_all')).resolves.toBe('{"a":1}');
    await expect(store.delete('cache:categories_all')).resolves.toBe(true);
    await expect(store.get('cache:categories_all')).resolves.toBeUndefined();
  });

  it('clear borra solo la caché HTTP (cache:*), no Bull ni el rate limit', async () => {
    const r = fakeRedis();
    r.data.set('cache:/products?q=x', '1');
    r.data.set('cache:categories_all', '1');
    r.data.set('bull:payments:1', '1');
    r.data.set('throttler:ip', '1');
    const store = new RedisKeyvStore(r as any);
    store.namespace = 'cache';
    await store.clear();
    expect([...r.data.keys()].sort()).toEqual(['bull:payments:1', 'throttler:ip']);
  });

  it('Redis no listo: miss inmediato, sin colgar la petición', async () => {
    const r = fakeRedis();
    r.isReady = false;
    const store = new RedisKeyvStore(r as any);
    await expect(store.get('cache:x')).resolves.toBeUndefined();
    await expect(store.set('cache:x', 'v')).resolves.toBe(false);
    expect(r.get).not.toHaveBeenCalled();
  });

  it('Redis colgado: responde miss tras el timeout', async () => {
    const r = fakeRedis();
    r.get.mockImplementation(() => new Promise(() => undefined));
    const store = new RedisKeyvStore(r as any);
    await expect(store.get('cache:x')).resolves.toBeUndefined();
  });

  it('deleteRedisKeysByPattern recorre con SCAN', async () => {
    const r = fakeRedis();
    r.data.set('cache:a', '1');
    r.data.set('cache:b', '1');
    await expect(deleteRedisKeysByPattern(r as any, 'cache:*')).resolves.toBe(2);
  });
});
