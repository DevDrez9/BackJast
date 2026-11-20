# 01 · Arquitectura del backend

## Stack

| Pieza | Tecnología | Uso |
|---|---|---|
| Framework | NestJS 11 (Express) | API REST + WebSocket |
| Base de datos | PostgreSQL vía Prisma 7 (`@prisma/adapter-pg`) | Persistencia. Esquema en `prisma/schema.prisma` |
| Colas / jobs | Redis + Bull | Emails, OCR de KYC, escrow (payouts y crons) |
| Caché | Redis (`cache-manager-redis-yet`) | Sesiones JWT (60 s), categorías, productos, ranking de tiendas |
| Rate limiting | `@nestjs/throttler` con storage en Redis | 100 req/min por IP global + límites por endpoint |
| Tiempo real | Socket.IO con adapter de Redis | Chat comprador-vendedor |
| Búsqueda | MeiliSearch (opcional, `USE_MEILISEARCH=true`) con fallback a Postgres | Búsqueda de productos |
| Archivos | Microservicio de storage externo (`STORAGE_SERVICE_URL`) | Imágenes de productos, KYC, perfiles, evidencias |
| Pagos | Pasarela externa (`PAYMENT_GATEWAY_URL`) | QR de cobro, payouts al vendedor, reembolsos |
| Email | Resend | Recuperación de contraseña y copia por email de cada notificación |
| OCR | tesseract.js | Verificación del CI en la foto del carnet |
| Seguridad | helmet, CORS, bcrypt, JWT, TOTP 2FA (speakeasy), AES para datos bancarios y CI | |
| Docs | `@nestjs/swagger` | `/api/docs` |

## Patrón: monolito modular

Cada dominio es un módulo Nest independiente (`src/<modulo>/`) con su controller, service y DTOs. Los módulos se comunican inyectando services, no por HTTP, así que cualquiera puede extraerse luego a un microservicio.

```
src/
├── auth/            Registro, login, 2FA, KYC (cola "kyc" + OCR)
├── users/           Cambio de rol, direcciones de entrega, GDPR, tiers de comprador (cron mensual)
├── categories/      Categorías y subcategorías
├── products/        Catálogo, medidas de ropa (validators/) + sincronización con MeiliSearch
├── offers/          Ofertas con descuento (cron de expiración)
├── stores/          Perfil y catálogo por fecha, encargados y métricas (staff/), ranking, plan, datos bancarios
├── storage/         Proxy al microservicio de archivos
├── cart/            Carrito (el checkout usa orders/checkout.service)
├── orders/          Checkout con QR único, órdenes, webhook de pagos, preparación en tienda
├── payments/        Cliente de la pasarela + PaymentIntent (QR único, reembolsos acotados)
├── escrow/          Retención y liberación de fondos (cola "escrow" + crons)
├── delivery/        Repartidores, envíos (Shipment), máquina de estados, tarifas y backoffice logístico
├── featured/        Destacados pagados (tarifas, compras, cron de vigencia)
├── analytics/       Conteo de vistas (Redis → ViewDaily cada 5 min)
├── home/            Portada: destacados pagados + más vistos
├── chat/            REST de sesiones + gateway Socket.IO + filtro de contenido + respuesta automática
├── reviews/         Reseñas y respuestas
├── support/         Tickets, disputas, resolución
├── notifications/   Notificaciones in-app + cola "email-queue"
├── admin/           Backoffice
├── health/          Health check (DB + Redis)
├── swagger/         Configuración y esquemas de la documentación OpenAPI
├── common/          Guards (JWT, roles), decorators, interceptor de auditoría, utilidades
└── prisma/          PrismaService
```

## Capas transversales (aplican a todas las requests)

1. **helmet** → cabeceras de seguridad.
2. **CORS** → solo `FRONTEND_URL` (con `credentials: true`).
3. **ThrottlerGuard global** → 100 req/min por IP (Redis). Algunos endpoints tienen un límite propio más estricto (login, 2FA, KYC, uploads, webhook).
4. **ValidationPipe global** con `whitelist`, `forbidNonWhitelisted` y `transform` → todo body/query con DTO se valida; las propiedades desconocidas producen **400**.
5. **JwtAuthGuard + RolesGuard** (por controller/endpoint) → el JWT se valida y el estado de la cuenta se relee de la BD (caché de 60 s).
6. **AuditInterceptor global** → cada POST/PUT/PATCH/DELETE (exitoso o fallido) se guarda en `AuditLog` con el body enmascarado (`password`, `token`, `ci`, datos bancarios → `***`). Se consulta en `GET /admin/audit-logs`.

## Procesos en segundo plano

| Proceso | Frecuencia | Qué hace |
|---|---|---|
| `releaseEscrowFunds` | cada hora (`0 * * * *`) | Órdenes `HELD_IN_ESCROW` con `confirmationDeadline` vencida → `PROCESSING_PAYOUT` y encola un payout. |
| `processPayout` | por orden (5 intentos, backoff exponencial desde 5 s) | Calcula neto = total − comisión del plan y pide el payout a la pasarela. Si falla 5 veces, la orden vuelve a `HELD_IN_ESCROW`. |
| `cancelAbandonedOrders` | cada 15 min | Órdenes `AWAITING_QR` con QR vencido → `REFUNDED` y devuelve el stock. Intentos de suscripción sin pagar > 1 h → `SUBSCRIPTION_EXPIRED`. |
| `releaseStuckEscrows` | diario 02:00 | Órdenes `HELD_IN_ESCROW` sin entregar en 14 días → `DISPUTED` + ticket automático a nombre del comprador (misma transacción) y aviso a ambas partes. |
| `reconcileOrphanedStock` | diario 03:00 | Corrige `stockReserved` que no corresponde a órdenes `AWAITING_QR`. |
| `expireOffers` | cada minuto | Ofertas `ACTIVE` con `endsAt` pasado → `EXPIRED`. |
| `updateBuyerTiers` | día 1 de cada mes 00:00 | Recalcula el tier del comprador según lo gastado en el último mes. |
| Cola `kyc` | por subida | OCR de la foto del carnet. |
| Cola `email-queue` | por notificación | Envía el email (3 intentos, backoff 2 s). |

## Servicios externos

- **Pasarela de pagos** (`PAYMENT_GATEWAY_URL`, header `X-API-KEY`): `POST /qr/generate` (QR de 15 min), `POST /payout/create`, `POST /refund/create`. Responde `{ estado, mensaje, datos }`; con `estado: "ERROR"` el backend devuelve 400 con `mensaje`.
- **Webhook entrante**: la pasarela llama a `POST /orders/webhook/payment` firmando el body crudo con HMAC-SHA256 (`WEBHOOK_SECRET`).
- **Storage** (`STORAGE_SERVICE_URL`, header `x-api-key`): `POST /storage/upload/single|multiple`, `DELETE /storage/delete`. Devuelve URLs públicas tipo `http://<storage>/uploads/<context>/<uuid>.webp`.

## Variables de entorno

| Variable | Obligatoria | Descripción |
|---|---|---|
| `DATABASE_URL` | Sí | Conexión a Postgres |
| `JWT_SECRET` | Sí | Firma de JWT (sesión, 2FA temporal, reset de contraseña) |
| `JWT_EXPIRATION` | No (`7d`) | Duración del accessToken |
| `ENCRYPTION_SECRET` | Sí | Cifrado de CI y datos bancarios |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | Sí | Bull, caché, throttler y adapter de Socket.IO |
| `PAYMENT_GATEWAY_URL` / `PAYMENT_GATEWAY_API_KEY` | Sí | Pasarela de pagos |
| `WEBHOOK_SECRET` | Sí | Validación HMAC del webhook |
| `STORAGE_SERVICE_URL` / `STORAGE_SERVICE_API_KEY` | Sí | Microservicio de archivos |
| `RESEND_API_KEY` / `EMAIL_FROM` | Sí en prod | Envío de emails |
| `FRONTEND_URL` | Sí | Origen permitido por CORS y base de los links de email. En el gateway de chat admite varios separados por coma |
| `USE_MEILISEARCH` / `MEILISEARCH_HOST` / `MEILISEARCH_API_KEY` | No | Activa el buscador externo |
| `PORT` | No (`4000`) | Puerto HTTP y WebSocket |
| `TRUST_PROXY` | No | `true` para leer la IP real de `X-Forwarded-For` en el rate limit del chat y en el conteo de vistas (solo detrás de un proxy confiable) |
| `ESCROW_CONFIRMATION_HOURS` | No (`24`) | Horas tras la entrega con PIN antes de liberar el pago al vendedor |
| `MAX_STORE_STAFF` | No (`4`) | Encargados activos por tienda |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` | No | Admin que crea `npx prisma db seed` |

## Levantar el proyecto

```bash
npm install
npx prisma migrate dev --name init   # primera vez tras el pivote a delivery (base regenerada)
npx prisma db seed                   # tarifas, categorías de ropa con medidas, planes, admin opcional
npm run start:dev              # http://localhost:4000 · Swagger en /api/docs

npm run build && npm run start:prod   # producción (dist/main.js)
npm test                              # tests unitarios (40 suites, 451 tests)
```

`tsconfig.build.json` compila solo `src/`, así que el build queda en `dist/main.js` (los scripts sueltos de la raíz, como `fix-bank-data.ts`, ya no entran en la compilación).

Los tests unitarios mapean `@nestjs/cache-manager` y `meilisearch` (paquetes solo-ESM) a stubs CommonJS en `test/stubs/` (`moduleNameMapper` en `package.json`), para que corran en cualquier versión de Node.

Requiere Postgres y Redis accesibles. Sin la pasarela o el storage la app arranca, pero los endpoints que los usan devuelven 500.
