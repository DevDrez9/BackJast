import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { Logger, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { setupSwagger } from './swagger/swagger.config';
import helmet from 'helmet';

import { RedisIoAdapter } from './common/adapters/redis-io.adapter';
import { HttpErrorLoggingFilter } from './common/filters/http-error-logging.filter';
import { gzipJsonMiddleware } from './common/http/gzip-json.middleware';
import { assertProductionReady } from './common/config/production-readiness';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  // 0. Faltantes para producción (sección 5 del informe del 19-11): con
  // NODE_ENV=production y un secreto de prueba, sin pasarela real o con
  // cuentas de prueba, el back no arranca. Fuera de producción solo avisa en el log.
  try {
    assertProductionReady(process.env, new Logger('Config'));
  } catch (err) {
    await app.close();
    throw err;
  }

  // Detrás de un proxy / balanceador (Nginx, Railway, Render, Cloudflare…)
  // la IP de cada petición es la del proxy. Sin esto el rate limit global
  // (ThrottlerGuard usa req.ip) lo comparten TODOS los usuarios. Con
  // TRUST_PROXY=true Express toma la IP real de X-Forwarded-For confiando en
  // un solo salto (el proxy propio), así un cliente no puede falsearla
  // agregando IPs al header. Para más saltos: TRUST_PROXY_HOPS=2.
  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS) || 1);
  }

  // Adapter de Redis para Socket.io: sin esto, en cualquier despliegue con
  // más de una instancia los mensajes de chat solo llegan a los sockets
  // conectados al mismo proceso. Reutiliza el mismo Redis que ya usan Bull
  // y el ThrottlerModule (REDIS_HOST/REDIS_PORT).
  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  // 1. Seguridad: Cabeceras HTTP (Anti XSS, Clickjacking, etc)
  app.use(helmet());

  // 1a. Tiempo del servidor en cada respuesta (N5 del 19-11: «Admin › Envíos
  // tarda ~35 s» y en el log no hay ningún LENTO, o sea que el back responde en
  // menos de 3 s y el resto es red/túnel). El front lo ve en la cabecera
  // `Server-Timing: app;dur=<ms>` (y `X-Response-Time`) y puede separar las dos cosas.
  app.use((req: any, res: any, next: () => void) => {
    const started = process.hrtime.bigint();
    const writeHead = res.writeHead;
    res.writeHead = function (...args: any[]) {
      try {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        if (!res.headersSent) {
          res.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`);
          res.setHeader('X-Response-Time', `${Math.round(ms)}ms`);
        }
      } catch {
        // nunca rompe la respuesta
      }
      return writeHead.apply(this, args);
    };
    next();
  });

  // 1b. Peticiones lentas (B7 del 04-11: «el mapa del admin pasó los 15 s» sin
  // nada en el log). Registra método, ruta, estado, tiempo y tamaño de la
  // respuesta de lo que tarde más de SLOW_REQUEST_MS (3000 por defecto; 0 lo apaga).
  const slowMs = Number(process.env.SLOW_REQUEST_MS ?? 3000);
  if (slowMs > 0) {
    const httpLogger = new Logger('HTTP');
    app.use((req: any, res: any, next: () => void) => {
      const started = Date.now();
      let finished = false;
      res.on('finish', () => {
        finished = true;
        const ms = Date.now() - started;
        if (ms < slowMs) return;
        const size = Number(res.getHeader('content-length')) || 0;
        const raw = Number(res.locals?.rawBytes) || 0;
        const kb = `${Math.round(size / 1024)} KB${raw ? ` gzip, ${Math.round(raw / 1024)} KB sin comprimir` : ''}`;
        httpLogger.warn(`LENTO ${req.method} ${req.originalUrl ?? req.url} → ${res.statusCode} en ${ms} ms (${kb})`);
      });
      // BT4 del 05-11: el front cortaba a los 15 s y no quedaba nada en el log
      // ('finish' no llega si el cliente cierra antes). Ahora queda «CORTADA».
      res.on('close', () => {
        if (finished) return;
        const ms = Date.now() - started;
        if (ms < slowMs) return;
        httpLogger.warn(
          `CORTADA ${req.method} ${req.originalUrl ?? req.url}: el cliente cerró a los ${ms} ms ${res.headersSent ? '(mientras se enviaba la respuesta: red o túnel lento)' : '(el servidor todavía no había respondido)'}`,
        );
      });
      next();
    });
  }

  // 1c. Compresión gzip de las respuestas JSON (el mapa del admin pesa cientos
  // de KB y por el túnel tarda). Se activa sola si el paquete está instalado:
  //   npm install compression
  // Sin el paquete: compresión propia con zlib (solo JSON / texto). GZIP=false la apaga.
  if (process.env.GZIP !== 'false') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const compression = require('compression');
      app.use(compression());
    } catch {
      app.use(gzipJsonMiddleware());
      new Logger('Bootstrap').log('Respuestas JSON comprimidas con gzip (zlib, sin el paquete «compression»)');
    }
  }

  // 2. CORS: Permitir peticiones del Frontend
  // FRONTEND_URL admite varios orígenes separados por coma (web, panel, etc.),
  // igual que los gateways de Socket.IO
  const corsOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({
    origin: corsOrigins.length === 1 ? corsOrigins[0] : corsOrigins,
    credentials: true,
    // Para que el front web pueda leer el tiempo del servidor (N5 del 19-11)
    exposedHeaders: ['Server-Timing', 'X-Response-Time'],
  });

  // 3. Validación Global Estricta
  // whitelist: true -> quita propiedades del JSON que no estén en el DTO
  // forbidNonWhitelisted: true -> lanza error si hay propiedades no esperadas
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true, // Transforma automáticamente los payloads a las instancias de los DTO
    }),
  );

  // 3b. Log de errores HTTP (4xx con su mensaje, 5xx). LOG_HTTP_ERRORS=false lo apaga.
  app.useGlobalFilters(new HttpErrorLoggingFilter(app.get(HttpAdapterHost).httpAdapter));

  // 4. Documentación Swagger (UI en /api/docs, JSON en /api/docs-json, YAML en /api/docs-yaml)
  // La configuración vive en src/swagger/swagger.config.ts para poder
  // reutilizarla en el script que exporta docs/openapi.json.
  // Swagger (/api/docs) activo salvo SWAGGER_ENABLED=false (apagarlo en producción)
  if (process.env.SWAGGER_ENABLED !== 'false') setupSwagger(app);

  // Enable graceful shutdown
  app.enableShutdownHooks();

  // Puerto por defecto 4000 para no chocar con Next.js (3000)
  await app.listen(process.env.PORT ?? 4000);
}
bootstrap();
