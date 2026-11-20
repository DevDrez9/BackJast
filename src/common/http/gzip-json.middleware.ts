import { gzipSync, constants } from 'zlib';

/**
 * Compresión gzip de las respuestas JSON / texto sin depender del paquete
 * `compression` (BT4 del 05-11: «Mis rutas» y la lista de rutas del admin
 * tardaban por el túnel de devtunnels; el JSON se reduce ~8–10 veces).
 *
 * Solo toca `res.send` con cuerpo string/Buffer (lo que usa Nest con
 * `res.json`): los archivos (Swagger UI, etiquetas PNG) y los sockets siguen
 * igual. Si el paquete `compression` está instalado, main.ts usa ese.
 */
export function gzipJsonMiddleware(minBytes = Number(process.env.GZIP_MIN_BYTES) || 1024) {
  return (req: any, res: any, next: () => void) => {
    const accepts = String(req.headers?.['accept-encoding'] ?? '');
    if (!/\bgzip\b/i.test(accepts) || req.method === 'HEAD') return next();
    const send = res.send.bind(res);
    res.send = (body: unknown) => {
      try {
        if (res.headersSent || res.getHeader('Content-Encoding')) return send(body);
        if (typeof body !== 'string' && !Buffer.isBuffer(body)) return send(body);
        const type = String(res.getHeader('Content-Type') ?? '');
        if (type && !/json|text|javascript|xml|svg/i.test(type)) return send(body);
        const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
        if (raw.length < minBytes) return send(body);
        const zipped = gzipSync(raw, { level: constants.Z_BEST_SPEED });
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(zipped.length));
        res.locals = { ...(res.locals ?? {}), rawBytes: raw.length };
        if (!type) res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return send(zipped);
      } catch {
        return send(body);
      }
    };
    next();
  };
}
