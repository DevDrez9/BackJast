# 01 · Arquitectura y despliegue

## Stack

| Pieza | Tecnología | Para qué |
|---|---|---|
| Framework | NestJS 11 sobre Express | API REST + WebSocket |
| Base de datos | PostgreSQL con Prisma 7 (`@prisma/adapter-pg`) | Persistencia. Esquema en `prisma/schema.prisma` |
| Colas y jobs | Redis + Bull | Escrow y payouts, OCR de KYC, envío de emails |
| Caché | Redis | Sesión (60 s), categorías, productos, ranking, portada |
| Rate limit | `@nestjs/throttler` con Redis | 100 req/min por IP + límites propios por endpoint |
| Tiempo real | Socket.IO con adapter de Redis | Chat comprador ↔ tienda |
| Búsqueda | Meilisearch (opcional) con respaldo en Postgres | Búsqueda de productos |
| Archivos | Microservicio de storage (`STORAGE_SERVICE_URL`) | Imágenes, KYC, comprobantes |
| Pagos | Pasarela externa (`PAYMENT_GATEWAY_URL`) | QR de cobro, payouts, reembolsos |
| Email | Resend | Recuperar contraseña y copia por email de las notificaciones |
| OCR | tesseract.js | Lectura del CI en la foto del carnet |
| Seguridad | helmet, CORS, bcrypt, JWT, TOTP (2FA), AES | Cuentas bancarias, CI y PIN de entrega cifrados |
| Documentación | `@nestjs/swagger` | `/api/docs` (interactivo) y `openapi.json` |

## Monolito modular

Cada dominio es un módulo de Nest (`src/<módulo>/`) con su controller, service y DTOs. Los módulos se hablan inyectando services (no por HTTP), así que cualquiera puede separarse después como microservicio.

```
src/
├── auth/            Registro, login, 2FA, KYC (cola "kyc" + OCR), recuperar contraseña
├── users/           Perfil (/users/me), pasar a vendedor, direcciones, GDPR, tiers de comprador
├── categories/      Categorías y subcategorías (con medidas de ropa)
├── products/        Catálogo, medidas por talla, sincronización con Meilisearch
├── offers/          Ofertas con descuento
├── stores/          Perfil y catálogo de la tienda, encargados (staff/), ranking, plan, datos bancarios
├── storage/         Proxy al microservicio de archivos
├── home/            Portada: destacados pagados + más vistos
├── analytics/       Conteo de vistas (Redis → ViewDaily)
├── cart/            Carrito
├── orders/          Checkout con QR único, webhook, pagos tardíos y verificación manual
├── payments/        Cliente de la pasarela + PaymentIntent (QR) + reembolsos acotados
├── escrow/          Retención y liberación de fondos (cola "escrow" + crons)
├── delivery/        Zonas de reparto, envíos, repartidores, tarifas, backoffice logístico
├── featured/        Destacados pagados
├── chat/            REST de conversaciones + gateway Socket.IO + filtro de contenido + respuesta automática
├── reviews/         Reseñas y respuestas del vendedor
├── support/         Tickets, disputas y su resolución
├── notifications/   Notificaciones in-app + cola de emails
├── admin/           Backoffice general
├── health/          Health check (DB + Redis)
├── swagger/         Configuración y esquemas de la documentación
├── common/          Guards, decorators, interceptor de auditoría, realtime, utilidades
└── prisma/          PrismaService
```

## Qué pasa con cada request

1. **helmet**: cabeceras de seguridad.
2. **CORS**: solo el origen `FRONTEND_URL`.
3. **Rate limit global**: 100 req/min por IP. Con `TRUST_PROXY=true` se usa la IP real del cliente detrás del proxy.
4. **Validación**: todo body/query se valida contra su DTO. Un campo que no esté en el DTO da **400**.
5. **JWT + roles**: el token se valida y el estado de la cuenta se relee de la base (caché de 60 s).
6. **Auditoría**: cada POST/PUT/PATCH/DELETE queda en `AuditLog` con datos sensibles enmascarados.

## Procesos en segundo plano

| Proceso | Frecuencia | Qué hace |
|---|---|---|
| `releaseEscrowFunds` | cada 10 min | Órdenes `HELD_IN_ESCROW` cuyo plazo de 24 h tras la entrega venció → `PROCESSING_PAYOUT` y se encola el payout |
| `processPayout` | por orden (5 intentos con espera creciente) | Paga al vendedor `total − comisión`, con el % congelado en la orden al comprar (`order.commissionPercentage`; las órdenes antiguas usan el plan vigente). Si falla 5 veces, la orden vuelve a `HELD_IN_ESCROW` |
| `cancelAbandonedOrders` | cada 15 min | QR vencidos → intent `EXPIRED`, órdenes `REFUNDED` (sin cobro), stock y cupo de oferta devueltos |
| `releaseStuckEscrows` | diario 02:00 | Pedidos pagados sin entregar en 14 días (local) o días estimados + 7 (interciudad) → `DISPUTED` + ticket |
| `reconcileOrphanedStock` | diario 03:00 | Corrige stock reservado sin orden pendiente |
| `expireOffers` | cada minuto | Ofertas vencidas → `EXPIRED` |
| `rotateStatuses` (destacados) | cada 10 min | Activa, vence y avisa 24 h antes del fin |
| `flush` (vistas) | cada 5 min | Pasa las vistas de Redis a la base |
| `updateBuyerTiers` | día 1 de cada mes | Recalcula el nivel del comprador |
| `backfillDisplayNames` | al arrancar | Completa `displayName` de las cuentas que no lo tienen (derivado del correo) |

## Servicios externos

- **Pasarela de pagos** (`X-API-KEY`): `POST /qr/generate` (QR de 15 min), `POST /payout/create`, `POST /refund/create`.
- **Webhook entrante**: la pasarela llama a `POST /orders/webhook/payment` con el header `X-Signature` = HMAC-SHA256 (base64) del body crudo usando `WEBHOOK_SECRET`.
- **Storage** (`x-api-key`): subir y borrar archivos; devuelve URLs públicas.

## Variables de entorno

| Variable | Obligatoria | Descripción |
|---|---|---|
| `DATABASE_URL` | sí | Conexión a Postgres |
| `JWT_SECRET` | sí | Firma de los JWT |
| `JWT_EXPIRATION` | no (`7d`) | Duración del accessToken |
| `ENCRYPTION_SECRET` | sí | Cifra CI, datos bancarios y PIN de entrega. **No cambiarla nunca** una vez que haya datos |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | sí | Colas, caché, rate limit, chat |
| `PAYMENT_GATEWAY_URL` / `PAYMENT_GATEWAY_API_KEY` | sí | Pasarela (usar https) |
| `WEBHOOK_SECRET` | sí | Firma del webhook (el mismo configurado en la pasarela) |
| `STORAGE_SERVICE_URL` / `STORAGE_SERVICE_API_KEY` | sí | Microservicio de archivos |
| `RESEND_API_KEY` / `EMAIL_FROM` | sí en producción | Emails (dominio verificado en Resend) |
| `FRONTEND_URL` | sí | Origen permitido por CORS y links de los emails. Para el chat acepta varios separados por coma |
| `USE_MEILISEARCH` / `MEILISEARCH_HOST` / `MEILISEARCH_API_KEY` | no | Buscador externo |
| `PORT` | no (`4000`) | Puerto HTTP y WebSocket |
| `TRUST_PROXY` / `TRUST_PROXY_HOPS` | no (`false` / `1`) | `true` si hay un proxy o balanceador delante |
| `ESCROW_CONFIRMATION_HOURS` | no (`24`) | Horas tras la entrega antes de pagar al vendedor |
| `LATE_PAYMENT_RECOVERY_HOURS` | no (`48`) | Horas tras vencer el QR en que un pago todavía recupera la compra |
| `LATE_PAYMENT_CLAIM_DAYS` | no (`7`) | Días para reportar el pago de un QR vencido |
| `MAX_STORE_STAFF` | no (`4`) | Encargados activos por tienda |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` | no | Admin que crea el seed |
| `SEED_TEST_ACCOUNTS` | no (`false`) | `true` = el seed crea las cuentas de prueba de staging (se ignora con `NODE_ENV=production`). Ver [07](07-cambios-desde-v2.md#staging) |
| `SEED_TEST_PASSWORD` | no (`Jota12345!`) | Contraseña de las cuentas de prueba |

## Base de datos

**Desarrollo** (sin migraciones):

```bash
npx prisma db push          # aplica el esquema; con cambios destructivos: --force-reset
npx prisma generate
npx prisma db seed
```

**Base existente (actualizar de v2 a v3):** `npx prisma db push`, o el script idempotente `psql "$DATABASE_URL" -f prisma/sql/2026-10-05-integracion-front.sql`. Después `npx prisma generate` y reiniciar.

**Producción** (con migraciones versionadas):

```bash
# una vez, en la máquina de desarrollo, con el esquema estable:
npm run db:migration:init   # escribe prisma/migrations/20261002000000_init/migration.sql → subirlo al repo

# en el servidor, con la base vacía:
npm run db:deploy           # prisma migrate deploy
npx prisma db seed          # planes, categorías de ropa con medidas, tarifas de ejemplo, admin
```

## Despliegue

1. Postgres, Redis, Meilisearch y el servicio de storage accesibles desde el servidor.
2. `.env` de producción con secretos nuevos (ver tabla).
3. `npm ci` → `npx prisma generate` → `npm run build` → `node dist/main` (con pm2 o Docker para reinicios).
4. Nginx o Caddy delante con HTTPS y **WebSockets habilitados** (para el chat).
5. Registrar en la pasarela la URL del webhook: `https://<api>/orders/webhook/payment`.
6. Monitoreo con `GET /health` y respaldos automáticos de Postgres.
7. Cargar desde el panel de admin: tarifas de delivery e interciudad, tarifas de destacados, categorías y repartidores.
8. Prueba completa en staging (con `ESCROW_CONFIRMATION_HOURS=1` para no esperar 24 h).
