# 01 · Arquitectura y despliegue

## Stack

| Pieza | Tecnología | Para qué |
|---|---|---|
| Framework | NestJS 11 sobre Express | API REST + WebSocket |
| Base de datos | PostgreSQL con Prisma 7 (`@prisma/adapter-pg`) | Persistencia. Esquema en `prisma/schema.prisma` |
| Colas y jobs | Redis + Bull | Escrow y payouts, OCR de KYC e identidad, emails y push |
| Caché | Redis | Sesión (60 s), categorías, productos, ranking, portada |
| Rate limit | `@nestjs/throttler` con Redis | 100 req/min por IP + límites propios por endpoint |
| Tiempo real | Socket.IO con adapter de Redis | Chat comprador ↔ tienda, avisos de pago y envío, rastreo del repartidor |
| Búsqueda | Meilisearch (opcional) con respaldo en Postgres | Búsqueda de productos |
| Archivos | Microservicio de storage (`STORAGE_SERVICE_URL`) | Imágenes, KYC e identidad, comprobantes |
| Rutas y mapas | Mapbox (con token) o proveedor LOCAL (línea recta + velocidad promedio) | Generación y orden de rutas, ETA; mapas del front con el token público |
| Push | Firebase Cloud Messaging (API HTTP v1), opcional | Notificaciones push a los dispositivos registrados |
| Pagos | Pasarela externa (`PAYMENT_GATEWAY_URL`) | QR de cobro, payouts, reembolsos |
| Email | Resend | Recuperar contraseña y copia por email de las notificaciones |
| OCR | tesseract.js | Lectura del CI en la foto del carnet |
| Seguridad | helmet, CORS, bcrypt, JWT, TOTP (2FA), AES | Cuentas bancarias, CI y PIN de entrega cifrados; QR de custodia con AES-256-GCM |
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
├── stores/          Perfil y catálogo de la tienda, encargados (staff/), ranking, datos bancarios, ganancias
├── plans/           Planes con opciones (NONE / MONTHLY / ANNUAL), suscripciones, beneficios, comisión vigente
├── identity/        Verificación de rostro + carnet (vendedores y repartidores), registro de repartidores
├── storage/         Proxy al microservicio de archivos
├── home/            Portada: destacados pagados + más vistos
├── analytics/       Conteo de vistas (Redis → ViewDaily)
├── cart/            Carrito
├── orders/          Checkout con QR único, webhook, pagos tardíos y verificación manual
├── payments/        Cliente de la pasarela + PaymentIntent (QR) + reembolsos acotados
├── escrow/          Retención y liberación de fondos (cola "escrow" + crons)
├── delivery/        Envíos, repartidores, tarifas y backoffice logístico. Submódulos:
│                    delivery-zones/ (zonas con color), warehouses/ (depósitos), runs/ (rutas y su generación),
│                    handoff/ (QR de custodia), custody/ (traspasos), tracking/ (rastreo y avisos de llegada), routing/ (Mapbox / local)
├── featured/        Destacados pagados y premios (1 destacado cada N ventas)
├── chat/            REST de conversaciones + gateway Socket.IO + filtro de contenido + respuesta automática
├── reviews/         Reseñas y respuestas del vendedor
├── support/         Tickets, disputas y su resolución
├── notifications/   Notificaciones in-app + colas de email y push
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
| Generación automática de rutas | cada depósito, en su horario | En el corte del recojo (13:00) genera la última ronda de recojo; al empezar el reparto (14:00) genera las rutas de entrega |
| Suscripciones | periódico | Avisos 7 días y 1 día antes de vencer, paso a `GRACE` y a `EXPIRED` (la tienda cae al plan de respaldo), cambios de plan programados |
| `identity` (cola) | por verificación | OCR del anverso del carnet y decisión del proveedor (o revisión manual) |
| Purga de fotos de identidad | diario 03:00 | Borra las fotos `IDENTITY_MEDIA_RETENTION_DAYS` días después de la decisión |
| Purga de puntos de rastreo | diario 04:00 | Borra posiciones de más de `TRACK_RETENTION_DAYS` días |
| `backfillLegacySellers` | al arrancar | Vendedores con KYC aprobado → verificación de identidad `isLegacy` (no se les pide nada) |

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
| `SERVICE_FEE_PER_PRODUCT` | no (`1`) | Tarifa de servicio por producto distinto (Bs) |
| `DEFAULT_COMMISSION_PERCENTAGE` / `SUBSCRIPTION_GRACE_DAYS` | no (`5` / `5`) | Comisión si ningún plan tiene opción NONE · días de gracia al vencer |
| `MAPBOX_SECRET_TOKEN` / `MAPBOX_PUBLIC_TOKEN` | no | Rutas y ETA con Mapbox (servidor) · token público para los mapas del front (`GET /config/maps`). Sin ellos: proveedor LOCAL |
| `MAPBOX_OPTIMIZATION_V2` / `MAPBOX_PROFILE` / `MAPBOX_STYLE_URL` | no | Beta v2 de Optimization · `mapbox/driving` · estilo del mapa |
| `DELIVERY_AVG_SPEED_KMH` / `ROUTING_ROAD_FACTOR` / `RUN_STOP_SERVICE_SECONDS` | no (`20` / `1.35` / `300`) | Proveedor local y ETA |
| `QR_ENCRYPTION_KEYS` / `QR_ENCRYPTION_KID` | **sí en producción** | Claves de los QR de custodia (`k2:<clave>,k1:<vieja>`) y la vigente. Sin ellas se derivan de `ENCRYPTION_SECRET` (solo desarrollo) |
| `DELIVERY_QR_TTL_SECONDS` | no (`600`) | Vida del QR de entrega del comprador |
| `ARRIVAL_NEAR_METERS` / `ARRIVAL_NEAR_SECONDS` / `ARRIVAL_ARRIVED_METERS` | no (`500` / `300` / `100`) | Umbrales de «cerca» y «llegó» |
| `TRACK_RETENTION_DAYS` / `WAREHOUSE_MISSING_HOURS` | no (`60` / `6`) | Historial de rastreo · horas para marcar un paquete recogido como faltante |
| `RECEPTION_MIN_OVERLAP_MINUTES` | no (`60`) | Coincidencia mínima del horario del comprador con el reparto |
| `FCM_SERVICE_ACCOUNT_JSON` (o `FCM_PROJECT_ID` + `FCM_CLIENT_EMAIL` + `FCM_PRIVATE_KEY`) | no | Push con Firebase. Sin esto el push queda apagado |
| `IDENTITY_PROVIDER` / `IDENTITY_PROVIDER_URL` / `IDENTITY_PROVIDER_API_KEY` | no (`MANUAL`) | Verificación de identidad: revisión del admin o proveedor KYC externo (`HTTP`) |
| `IDENTITY_HASH_SECRET` | **sí en producción** | HMAC del CI para detectar cuentas duplicadas (por defecto `ENCRYPTION_SECRET`) |
| `IDENTITY_FACE_MATCH_MIN` / `IDENTITY_LIVENESS_MIN` / `IDENTITY_GRAY_MARGIN` / `IDENTITY_MEDIA_RETENTION_DAYS` | no (`0.9` / `0.9` / `0.1` / `30`) | Umbrales del proveedor y días que se guardan las fotos |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` | no | Admin que crea el seed |
| `SEED_TEST_ACCOUNTS` | no (`false`) | `true` = el seed crea las cuentas de prueba de staging (se ignora con `NODE_ENV=production`). Ver [08](08-cambios-desde-v3.md#5-cuentas-de-staging) |
| `SEED_TEST_PASSWORD` | no (`Jota12345!`) | Contraseña de las cuentas de prueba |

## Base de datos

**Desarrollo** (sin migraciones):

```bash
npx prisma db push          # aplica el esquema; con cambios destructivos: --force-reset
npx prisma generate
npx prisma db seed
```

**Base existente (actualizar a v4):** `npx prisma db push`, o los scripts idempotentes en orden con `npm run db:sql -- <archivo>` (no necesita psql):

```bash
npm run db:sql -- prisma/sql/2026-10-05-integracion-front.sql prisma/sql/2026-10-06-delivery-prioritario-costos.sql \
  prisma/sql/2026-10-13-deposito-rutas-planes-identidad.sql prisma/sql/2026-10-14-zonas-horarios-beneficios.sql
npx prisma generate
```

Después: crear las zonas (`POST /admin/delivery-zones`) y el depósito de cada área con envíos estándar (`POST /admin/warehouses`) con sus operadores, marcar el `riderType` de cada repartidor y revisar los planes. Las tiendas y las direcciones viejas deben completar zona + pin.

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
4. Nginx o Caddy delante con HTTPS y **WebSockets habilitados** (chat y rastreo).
5. Registrar en la pasarela la URL del webhook: `https://<api>/orders/webhook/payment`.
6. Monitoreo con `GET /health` y respaldos automáticos de Postgres.
7. Cargar desde el panel de admin: zonas con color, depósitos y operadores, tarifas de delivery (con `priorityFee`) e interciudad, tarifas de destacados, planes, categorías y repartidores (con `riderType`).
8. Prueba completa en staging (con `ESCROW_CONFIRMATION_HOURS=1` para no esperar 24 h).
