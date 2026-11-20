# Correcciones del back — 30/10/2026 (tarde)

Cubre el reporte `Jast - fallos del BACK en el celular (2026-10-30)` (B1, BN1–BN8 y pendientes B3, B4, B7, B9, B10) y lo que salió en `logs/back.log` de la prueba de hoy.

**Verificación:** `tsc --noEmit` sin errores (incluye los seeds) · **las 81 suites de Jest en verde** · chequeo de inyección de dependencias (Nest) OK con `PAYMENT_PROVIDER=fake`.
Respaldo previo: `Claude outputs/respaldo-antes-de-arreglos-2026-10-30-tarde.tar.gz`.

---

## Lo que dice el log de hoy

| Hora | Qué pasó | Causa |
|---|---|---|
| 12:55, 13:08, 13:21 | QR de compra, destacado y reembolso → 502 | La pasarela responde **401 «API Key invalida o inactiva»**. No es la URL ni un certificado: la key del `.env` está inactiva |
| 12:17 | 8 auto-disputas al arrancar (y 48 en total en el panel) | Órdenes del seed de carga pagadas y sin entregar con más de 7 días (interciudad) |
| 13:55–14:06 | `POST /storage/upload` y documentos de identidad → 500 | El microservicio de archivos (`localhost:3003`) **no estaba corriendo** (`ECONNREFUSED`) |
| 13:11–14:25 | `GET /orders/my-purchases` y `GET /cart` → 403 | La app los pide con el repartidor y el admin (no tienen rol comprador). Es del front: no llamarlos con esos roles |
| 13:14 | `POST /delivery/orders/1b156ca1/pickup` → 400 | Doble toque: la orden ya estaba recogida. El recojo por tienda nuevo es idempotente |
| — | Correos a `@jota.test` y `@carga.jota.test` | Siguen las cuentas viejas: **el seed no se volvió a correr** (por eso siguen B5 y B6) |

---

## Lo que tienes que hacer tú

| Qué | Cómo | Por qué |
|---|---|---|
| **1. Correr el SQL de hoy** (antes de usar la app) | `npm run db:sql -- prisma/sql/2026-10-30-correcciones-tarde.sql` y luego `npx prisma generate` | Agrega 3 columnas a `DeliveryZone` (si no, `GET /delivery-zones` falla), el índice del mapa, completa los beneficios de los planes y normaliza los celulares |
| **2. Reiniciar el back** | `npm run start:dev` | Para que tome `PAYMENT_PROVIDER=fake` del `.env` (ya quedó agregado) |
| **3. Volver a correr los seeds** | `npx prisma db seed` y `npm run db:seed:large -- --reset` | Fotos, marca Jast, pedidos del comprador y la tienda demo (B5, B6) y sin auto-disputas al cargar (BN4) |
| 4. Levantar el storage | el microservicio en el puerto 3003 | Sin él no se suben fotos ni documentos (ahora responde 503 `STORAGE_UNAVAILABLE`) |
| 5. Key de la pasarela | `.env` → `PAYMENT_GATEWAY_API_KEY` (y quitar `PAYMENT_PROVIDER=fake`) | Mientras no haya una key activa, el modo simulado permite probar todo el flujo del dinero |
| 6. Token de Mapbox (BN6) | `.env` → `MAPBOX_PUBLIC_TOKEN=pk.…` | `GET /maps/config` ya lo devuelve; hoy está vacío y la app cae a OpenStreetMap |
| 7. Túnel (BN8) | VS Code → pestaña **Puertos** → puerto 4000 → visibilidad **Public**, o `devtunnel host -p 4000 --allow-anonymous` (mejor un túnel con nombre fijo para los testers) | El 406 que redirige a `github.com/login` es el túnel en modo privado, no el back |

---

## Estado por fallo

| # | Estado | Qué cambió |
|---|---|---|
| **B1** Pasarela | ✅ modo simulado · ⚠️ falta la key real | `PAYMENT_PROVIDER=fake` (bloqueado con `NODE_ENV=production`: el back no arranca). QR PNG de prueba (vence en 15 min); **`POST /dev/payments/:intentId/confirm`** dispara el **mismo** `handleWebhook` que la pasarela con el monto exacto → custodia, PIN, destacados, planes y pago tardío; reembolsos responden OK; los payouts se aceptan solos a los 3 s (`FAKE_PAYOUT_RESULT=accept|reject|off`, `FAKE_PAYOUT_DELAY_MS`). Admin: `POST /dev/payouts/:transactionId/accept|reject`. `GET /dev/payments/mode` → `{ provider: "fake" \| "gateway" }`. Lo confirma el dueño del pago (comprador o tienda) o ADMIN/SUPPORT. Con la pasarela real todo `/dev/*` responde 404 |
| **BN1** Tienda en el límite | ✅ | Productos de una tienda que llegó al límite de ventas del mes traen **`purchasable: false`**, `unavailableReason: "STORE_SALES_LIMIT"` y `unavailableMessage`. En: `GET /products` (tarjeta y `view=full`), `GET /products/:id`, catálogo de la tienda, favoritos, portada y `GET /cart`. Sin stock: `OUT_OF_STOCK`. **Salen de la portada** (productos y tiendas destacadas) mientras dure el bloqueo. Misma regla que el checkout, caché de 60 s (`SALES_LIMIT_CACHE_MS`) |
| **BN2** Premios con plan oficial | ✅ | Dos causas: (1) los beneficios se leían del plan asignado y no de la **suscripción vigente** (como la comisión); ahora `GET /featured/credits` y el conteo de ventas usan el plan de la suscripción ACTIVE/GRACE. (2) El plan OFICIAL de la base se creó antes de los beneficios (`featuredEverySales` vacío) y el seed no lo pisaba: el SQL y el seed lo completan solo si nunca se configuró |
| **BN3** Recojo por tienda | ✅ | **`POST /delivery/shipments/:id/pickup { sellerId }`**: marca juntas las órdenes pagadas de esa tienda, una sola notificación, y si no queda nada el envío pasa a `PICKED_UP`. Responde el envío + `shipmentPickedUp` + `pickedUpOrderIds`. Idempotente (doble toque → `pickedUpOrderIds: []`). Sin `sellerId` recoge todo lo pendiente. Rutas estándar: pasa cada paquete por su parada |
| **BN4** Disputas automáticas | ✅ | Tickets con **`reportedBy: { type, displayName, userId }`**: `Sistema` / `Repartidor` / `Soporte`, o el nombre del usuario si lo abrió él. Seed de carga: las órdenes pagadas en camino tienen como mucho 3 días y, en un envío fallido en disputa, **todas** sus órdenes quedan en disputa con su ticket (antes las demás quedaban retenidas y el job las disputaba al arrancar) |
| **BN5** Auditoría | ✅ | Acción por ruta: `LOGIN`, `CLAIM`, `PICKUP`, `RESOLVE`, `READY`, `REGISTER`… (el resto `CREATE/UPDATE/DELETE`). El login se registra a nombre de quien entró. **Solo se registra lo que se completó**; la excepción es `LOGIN_FAILED` (sirve para detectar ataques) |
| **BN6** Mapbox | ⚠️ config | Cargar `MAPBOX_PUBLIC_TOKEN` |
| **BN7** Celulares | ✅ | Todos los DTO de contacto (direcciones, recojo, depósitos, emergencia) guardan `+591XXXXXXXX` como las cuentas (un fijo de 7 dígitos solo pierde espacios). El SQL migra direcciones, tiendas, depósitos, postulaciones, envíos en curso y cuentas (sin tocar una cuenta si chocaría con otra) |
| **BN8** Túnel | ⚠️ infra | Ver la tabla de arriba |
| **B3** Notificación de soporte | ✅ (back) | El back guarda `type: "SUPPORT"` desde ayer (también push). Si la app muestra «Cuenta», es porque no conoce `SUPPORT`: agregarlo en el front. El aviso al admin ya no muestra el enum: «Consulta #40CBC9D6 · **Otro**: …». El seed de carga también usa `SUPPORT` |
| **B7** Mapa en vivo | ✅ | `GET /admin/delivery/map` responde al instante con el último mapa (hasta 60 s, `ADMIN_MAP_STALE_MS`) y lo refresca en segundo plano: el panel no espera la consulta. Máximo 100 rutas (`ADMIN_MAP_MAX_RUNS`), índice nuevo `(status, createdAt)` y aviso en el log si tarda más de 2 s (para ver dónde se va el tiempo) |
| **B9** Indicadores | ✅ (desde ayer) | `GET /support/stats`: `kycPending` = KYC de **tiendas**; `identityInReview` = verificaciones de **identidad** en revisión. Son cosas distintas: el panel debe mostrar las dos |
| **B10** Repartidor «Sin verificar» | ✅ | `claim` exige `deliveryProfile.isVerified` (Carlos Mamani sí lo está; «Sin verificar» era su identidad). `GET /admin/users` → `verification.primary` (`rider` para repartidores) y **`verification.label`** («Verificado», «En revisión», «Rechazado», «Sin verificar») para la insignia |
| Zonas (agregado) | ✅ | `GET /delivery-zones` (y el del admin) trae `lat`, `lng`, `radiusM` y `centerSource`: el que cargue el admin (`POST/PATCH /admin/delivery-zones` con `lat`, `lng`, `radiusM`) o, si no, el promedio de los pines de direcciones y tiendas (`PINS`) |
| Storage caído (log) | ✅ | 503 `{ code: "STORAGE_UNAVAILABLE" }` con mensaje claro en vez de 500 |

---

## Cambios de contrato para el front

- **Pagos simulados:** `GET /dev/payments/mode`; con `fake`, mostrar «Simular pago» en la pantalla del QR → `POST /dev/payments/:intentId/confirm` (el `intentId` es `paymentIntent.id`). Después, el polling o el socket `paymentConfirmed` siguen igual.
- **Productos:** `purchasable`, `unavailableReason`, `unavailableMessage` en tarjetas, detalle, portada y carrito. Con `purchasable: false` ocultar «Comprar ahora» / «Agregar al carrito» y mostrar `unavailableMessage`.
- **Repartidor:** `POST /delivery/shipments/:id/pickup { sellerId }` en lugar de un `pickup` por orden.
- **Tickets:** usar `reportedBy.displayName` para «Reportado por».
- **Admin usuarios:** usar `verification.label` para la insignia.
- **Zonas:** `lat`, `lng`, `radiusM`, `centerSource`.
- **Notificaciones:** soportar `type: "SUPPORT"`.
- **Archivos:** 503 `STORAGE_UNAVAILABLE`.
- No llamar `GET /orders/my-purchases` ni `GET /cart` con usuarios sin rol comprador.

## Archivos tocados

Nuevos: `src/dev-payments/*` (módulo, controlador, servicio y test), `src/plans/sales-limit.util.ts` (+ test), `src/common/interceptors/audit.interceptor.spec.ts`, `prisma/sql/2026-10-30-correcciones-tarde.sql`.
Pagos: `payments/payments.service.ts` (+ test), `app.module.ts`, `.env.example`, `.env` (`PAYMENT_PROVIDER=fake`).
Catálogo: `products/product-card.ts`, `products/products.service.ts` (+ test), `home/home.service.ts`, `cart/cart.service.ts`, `cart/cart.controller.ts`, `swagger/responses.ts`.
Planes: `featured/featured-credits.service.ts` (+ test), `prisma/seed.ts`.
Logística: `delivery/delivery.service.ts` (+ test), `delivery/delivery.controller.ts`, `delivery/dto/delivery-actions.dto.ts`, `delivery/tracking/tracking.service.ts`, `delivery/delivery-zones/*`, `prisma/schema.prisma` (zona + índice).
Soporte y auditoría: `support/support.service.ts`, `support/ticket-origin.util.ts`, `support/support-general.spec.ts`, `common/interceptors/audit.interceptor.ts`, `swagger/responses-front.ts`.
Otros: `admin/admin.service.ts`, `common/decorators/phone.decorator.ts`, `storage/storage.service.ts`, `prisma/seed-large.ts`.
