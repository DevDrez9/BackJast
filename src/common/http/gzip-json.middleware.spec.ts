import { gunzipSync } from 'zlib';
import { gzipJsonMiddleware } from './gzip-json.middleware';

describe('gzipJsonMiddleware (BT4: respuestas JSON comprimidas sin el paquete compression)', () => {
  const fakeRes = () => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
    const res: any = {
      headersSent: false,
      sent: undefined as unknown,
      getHeader: (k: string) => headers[Object.keys(headers).find((h) => h.toLowerCase() === k.toLowerCase()) ?? ''],
      setHeader: (k: string, v: string) => (headers[k] = v),
      headers,
    };
    res.send = (b: unknown) => ((res.sent = b), res);
    return res;
  };
  const big = JSON.stringify({ data: Array.from({ length: 200 }, (_, i) => ({ id: i, name: 'Ruta de entrega Sopocachi' })) });

  it('comprime el JSON grande si el cliente acepta gzip', () => {
    const res = fakeRes();
    gzipJsonMiddleware(1024)({ headers: { 'accept-encoding': 'gzip, deflate, br' }, method: 'GET' }, res, () => undefined);
    res.send(big);
    expect(res.headers['Content-Encoding']).toBe('gzip');
    expect(Buffer.isBuffer(res.sent)).toBe(true);
    expect(gunzipSync(res.sent as Buffer).toString('utf8')).toBe(big);
    expect((res.sent as Buffer).length).toBeLessThan(big.length / 5);
  });

  it('no toca respuestas chicas, clientes sin gzip ni binarios', () => {
    const small = fakeRes();
    gzipJsonMiddleware(1024)({ headers: { 'accept-encoding': 'gzip' }, method: 'GET' }, small, () => undefined);
    small.send('{"ok":true}');
    expect(small.sent).toBe('{"ok":true}');

    const noGzip = fakeRes();
    gzipJsonMiddleware(1024)({ headers: {}, method: 'GET' }, noGzip, () => undefined);
    noGzip.send(big);
    expect(noGzip.sent).toBe(big);

    const png = fakeRes();
    png.headers['Content-Type'] = 'image/png';
    gzipJsonMiddleware(1024)({ headers: { 'accept-encoding': 'gzip' }, method: 'GET' }, png, () => undefined);
    const bin = Buffer.alloc(5000);
    png.send(bin);
    expect(png.sent).toBe(bin);
  });
});
