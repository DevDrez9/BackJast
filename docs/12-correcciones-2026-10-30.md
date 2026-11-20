# Correcciones del back — 30/10/2026

Cubre los 7 fallos del log del 29/10 (`fallos-prueba-2026-10-29.md`) y los 11 del reporte del front (`Jast - fallos del BACK en el celular`, B1–B11).

**Verificación:** `tsc --noEmit` sin errores · **las 78 suites de Jest en verde** (más de 690 tests) (incluye los de pagos, escrow, checkout, suscripciones y soporte).
Respaldo previo a los cambios: `Claude outputs/respaldo-antes-de-arreglos-2026-10-29.tar.gz`.

> Una parte se hizo el 29/10 (19:00–19:25) y hoy se revisó y completó. Lo nuevo de hoy: **B7, B8, B9**, el **log de errores 4xx/5xx** y el diagnóstico de la advertencia de `pg`.

---

## Lo que tienes que hacer tú (no se arregla con código)

| Qué | Dónde | Por qué |
|---|---|---|
| **API key válida de la pasarela sandbox** | `.env` → `PAYMENT_GATEWAY_API_KEY` (y `https` en `PAYMENT_GATEWAY_URL` si la pasarela lo soporta) | La pasarela responde «API Key invalida o inactiva». Sin esto no hay QR ni reembolsos (B1). Después confirmar el webhook `POST /orders/webhook/payment` |
| **Remitente de correo verificado** | `.env` → `EMAIL_FROM` (para probar: `onboarding@resend.dev`) | `noreply@market.local` no está verificado en Resend: ningún correo sale |
| **CORS** | `.env` → `FRONTEND_URL="http://localhost:3000,https://82xmdjxm-4000.brs.devtunnels.ms,<dominio real>"` | Hoy es el de ejemplo. La app móvil no lo necesita; el panel web sí |
| **Volver a correr los seeds** | `npx prisma db seed` y `npm run db:seed:large -- --reset` | Fotos, marca Jast y pedidos demo (B5, B6) |
| **Reiniciar el back** | — | El back no estaba corriendo; con `start:dev` toma todo |
| Caché de categorías | `POST /products/reindex` (limpia la caché HTTP) o esperar 1 h | `GET /categories` tiene caché de 1 h en Redis: hasta que venza puede devolver el formato viejo con fechas |

---

## Estado por fallo

### Reporte del front

| # | Estado | Qué cambió |
|---|---|---|
| **B1** QR y reembolsos | ✅ código · ⚠️ falta la API key | Cualquier fallo de la pasarela (HTTP 4xx/5xx, red, timeout o `estado: 'ERROR'`) responde **502** con `code: "PAYMENT_PROVIDER_ERROR"` y `operation: QR | PAYOUT | REFUND`, en checkout, destacados, planes y reembolsos. El log registra el status y el mensaje real de la pasarela. Al comprador no le llega el detalle interno (en reembolsos y payouts el admin ve `detail`). El stock y la oferta se liberan igual que antes |
| **B2** Celular con espacios | ✅ | `src/common/utils/phone.util.ts` + decoradores `@NormalizePhone()` (cuentas: login, registro, cambio de contacto, encargados, alta de repartidor → `+591XXXXXXXX`) y `@CleanPhone()` (contacto: direcciones, recojo de la tienda, depósitos, identidad → sin espacios ni guiones). El login encuentra la cuenta escriba como escriba el número |
| **B3** Notificación de soporte | ✅ | Tipo **`SUPPORT`** (antes `SYSTEM`), `link: "/support/my-tickets"` (staff: `/support/tickets`) y código corto **`#17E40CA6`** en lugar del UUID. Igual en la respuesta y el cierre del ticket |
| **B4** Disputa automática | ✅ | Los textos usan **`#JST-06B14F02`**. Los tickets traen `code`, `orderCode`, **`origin`** (`USER`/`RIDER`/`SUPPORT`/`SYSTEM`) y `originLabel` («el repartidor»). `related.displayTitle` = «Disputa del pedido #JST-…: producto». `creatorId` sigue siendo el comprador (dueño del caso): el front debe mostrar «Reportado por» con `originLabel` |
| **B5** Seed sin fotos / marca JOTA | ✅ (correr el seed) | Productos del seed base con 3 fotos acordes (LoremFlickr), logo y banner de tienda. Seed de carga sin paisajes de picsum (`SEED_IMAGE_PROVIDER=picsum` las vuelve a poner). «JOTA» → «Jast» en seeds, correos, Swagger y enlaces compartidos |
| **B6** Comprador sin órdenes | ✅ (correr el seed) | `npx prisma db seed` crea 6 pedidos de `+59170000002` a la tienda `+59170000003`: **pagada, lista, en camino, entregada (en custodia), finalizada (pago liberado) y con disputa** por entrega fallida. Repartidor `+59170000006`. **PIN de entrega: `246810`**. No se duplican si ya existen |
| **B7** Mapa en vivo lento | ✅ | `GET /admin/delivery/map`: los repartidores de todas las zonas y las rutas abiertas se consultan **en paralelo** (antes zona por zona y luego las rutas), con una sola consulta de perfiles. Las rutas en curso van primero si hay más de 200. **Caché de 5 s** por filtro (`ADMIN_MAP_CACHE_MS`), porque el panel refresca cada 10 s. Si sigue lento por el túnel, filtrar con `?warehouseId=` |
| **B8** Campos expuestos | ✅ | `GET /categories` y `subcategory`/`category` de `GET /products/:id` ya no traen `createdAt`, `updatedAt` ni `deletedAt`. El detalle del producto ya no trae `stockReserved`. Se dejaron `sellerId` y `subcategoryId` porque también están en las tarjetas del catálogo y el front los puede usar para navegar |
| **B9** Indicadores del panel | ✅ | `GET /support/stats` ahora trae cada contador con su criterio: `kycPending` (= `/admin/kyc-pending`, KYC de tiendas), **`identityInReview`** (= `/admin/identity/verifications`, MANUAL_REVIEW), `riderApplicationsPending`, **`failedDeliveries`** (envíos que están ahora en `FAILED_DELIVERY`), `openDisputes` y `payoutsFailed`. El «1» era el KYC de tiendas, que no es lo mismo que la verificación de identidad: el panel debe mostrar los dos |
| **B10** Repartidor «Sin verificar» | ✅ (era un malentendido) | `claim` **sí** exige `deliveryProfile.isVerified`. «Sin verificar» era la verificación de identidad. `GET /admin/users` trae ahora `verification: { identity, seller, rider, canDeliver }`: el panel debe usar `rider`/`canDeliver` para el repartidor |
| **B11** Buscar por celular | ✅ | `GET /admin/users?q=` busca por nombre, correo, tienda, inicio del id o **celular por dígitos** (`70000002`, `+591 7000-0002`, `59170000002`) |

### Log del 29/10

| # | Estado | Qué cambió |
|---|---|---|
| 1 Pasarela → 500 | ✅ | Ver B1 |
| 2 Correos | ✅ código · ⚠️ falta `EMAIL_FROM` | No se manda correo a dominios que no reciben correo (`.test`, `.local`, `.example`, `.invalid`, `localhost`): las cuentas del seed ya no generan rebotes. Los rechazos definitivos de Resend (4xx salvo 429) **no se reintentan**. Chat: como máximo **un correo por conversación cada 30 min** (push e in-app siempre) |
| 3 CORS | ⚠️ config | Ver la tabla de arriba |
| 4 Cuentas `@jota.test` | ✅ | Resuelto el 29/10 con `SEED_TEST_ACCOUNTS=true` |
| 5 Celular sin `+591` | ✅ | Ver B2 |
| 6 Advertencia de `pg` | 🔎 diagnosticado | No viene de nuestro código: se revisaron todas las `$transaction` y funciones que reciben `tx`, y ninguna lanza consultas en paralelo. Viene de dentro de `@prisma/adapter-pg` 7.x con `pg` ≥ 8.19 (la versión que agregó el aviso). Hoy no rompe nada. Se arregla actualizando Prisma cuando salga el fix, o fijando `pg` en 8.18 mientras tanto |
| 7 Suscripción huérfana | ✅ | El QR se pide **antes** de cancelar la pendiente anterior y de crear la nueva. Si la pasarela falla (502), no se toca nada |

### Nuevo: log de errores HTTP
`src/common/filters/http-error-logging.filter.ts` (global en `main.ts`). Cada 4xx sale en la consola como `WARN [HTTP] POST /auth/login → 401 Credenciales inválidas (user anónimo)` y cada 5xx como `ERROR`, con el `code` si lo hay (`[PAYMENT_PROVIDER_ERROR]`). La respuesta al cliente no cambia. Se apaga con `LOG_HTTP_ERRORS=false`.

---

## Cambios de contrato para el front

- **502 `PAYMENT_PROVIDER_ERROR`** en `POST /cart/checkout`, `POST /orders`, `POST /featured/placements`, `POST /stores/me/subscription` (+ `/renew`) y en la resolución de disputas con reembolso. Cuerpo: `{ statusCode: 502, error: "Bad Gateway", code: "PAYMENT_PROVIDER_ERROR", operation, message }`. Mostrar «el cobro no está disponible, intenta en unos minutos».
- Notificaciones: nuevo `type: "SUPPORT"` con `link`.
- Tickets (`/support/my-tickets`, `/support/tickets`): `code`, `orderCode`, `origin`, `originLabel`; `related.displayTitle`.
- `GET /admin/users`: parámetro `q` y objeto `verification`.
- `GET /support/stats`: 6 contadores nuevos.
- `GET /categories` y `GET /products/:id`: sin fechas internas ni `stockReserved`.

## Archivos tocados
Pagos: `payments/payments.service.ts`, `payments/payment-provider.exception.ts` (nuevo), `orders/checkout.service.ts`, `plans/subscriptions.service.ts`, controladores de carrito, órdenes, destacados y planes (Swagger 502).
Celulares: `common/utils/phone.util.ts`, `common/decorators/phone.decorator.ts` (nuevos), 9 DTO, `users/users.service.ts`, `admin/admin.service.ts`, `admin/admin.controller.ts`.
Correo: `notifications/notifications.service.ts`, `notifications/email.processor.ts`, `notifications/providers/email.service.ts`.
Soporte y disputas: `support/support.service.ts`, `support/ticket-origin.util.ts` y `common/utils/display-code.util.ts` (nuevos), `escrow/escrow.service.ts`, `delivery/delivery.service.ts`, `delivery/delivery-admin.service.ts`, `orders/orders.service.ts`.
Hoy: `delivery/tracking/tracking.service.ts`, `categories/category-select.ts` (nuevo), `categories/categories.service.ts`, `categories/categories.controller.ts`, `products/products.service.ts`, `swagger/entities.ts`, `swagger/responses.ts`, `common/filters/http-error-logging.filter.ts` (nuevo) + test, `main.ts`.
Seeds: `prisma/seed.ts`, `prisma/seed-large.ts`. Marca: `auth/auth.service.ts`, `share/*`, `swagger/swagger.config.ts`.
Tests actualizados o nuevos: pagos, checkout, suscripciones, correo, notificaciones, escrow, soporte, celulares y filtro de log.
