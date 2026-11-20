# 06 — Cambios para integrar el front (2026-10-05)

Respuesta al documento «Lo que falta en el backend v2 para integrar el front». Todo lo de esta página ya está en el código y en `docs/openapi.json`.

## Decisiones de producto tomadas

| # | Pregunta | Decisión |
|---|---|---|
| 1 | Tallas en la compra | El comprador elige talla. `size` en carrito y orden, validado contra las claves de `measurements.sizes`. **El stock sigue siendo único por producto** (todas las tallas suman). |
| 2 | Nombre visible | `displayName` **opcional** en el registro y editable en `PATCH /users/me`. Si falta se deriva del correo (`daniela.rojas@gmail.com` → «Daniela Rojas»); las cuentas existentes se completan solas al arrancar el backend. |
| 3 | Favoritos | En el servidor: `GET/POST/DELETE /users/me/favorites` (+ `GET /ids` y `POST /sync` para subir los del teléfono). |
| 4 | Descripción de la tienda | `description` en `PATCH /stores/profile`, `GET /stores/:sellerId`, `GET /users/me`. |
| 5 | Cuenta | `POST /auth/change-password { currentPassword, newPassword }`. Cambiar celular o correo sigue sin endpoint. |
| 6 | Push | `POST /users/me/devices { token, platform }`, `GET /users/me/devices`, `DELETE /users/me/devices/:token`. Solo se guardan los tokens; el envío de push con FCM queda pendiente. |
| 7 | Chat sin socket | `POST /chat/sessions/:id/messages { content }` como respaldo. Además, eventos `paymentConfirmed` y `shipmentUpdated`. |

## Bloqueantes resueltos

1. **Recojo y respuesta automática de mi tienda.** `GET /users/me` → `sellerProfile` y `PATCH /stores/profile` devuelven `pickupAddress`, `pickupReference`, `pickupPhone`, `pickupHours`, `pickupLat`, `pickupLng`, `autoReplyEnabled`, `autoReplyTemplate`. `sellerProfile.hasPickupAddress` sirve para el checklist de onboarding.
2. **Cotización antes del QR.** `POST /cart/quote { addressId }` y `POST /orders/quote { productId, quantity, addressId, size? }` (rol BUYER, 200) → `{ currency, itemsAmount, deliveryAmount, totalAmount, shipments[], items[], errors[], canCheckout }`. No reserva stock ni genera QR, y no corta en el primer error: cada producto que no se puede comprar va en `errors[{ productId, size, message }]`.
3. **Checkout completo por su QR.** `GET /payment-intents/:id` (dueño del QR) → `{ paymentIntent, qrData, shipments, orders, featuredPlacement }`, igual que la respuesta del checkout. `qrData` es null si el QR ya no se puede pagar.
4. **Tienda en mis compras.** `product.seller { id, storeName, logoUrl }` en `GET /orders/my-purchases`.
5. **Nombre visible.** `displayName` en `User`, expuesto en: login/registro (`user.displayName`), `GET /users/me`, chats (`buyer.user.displayName`, `assignedStaff.displayName`), reseñas públicas (`buyer.user.displayName`, sin correo), orden (`buyer.user.displayName`), ventas (`buyer.displayName`), repartidores (`pickupRider`/`dropoffRider`, `AdminRiderDto.user`), encargados (`StoreStaffEntity.user`) y admin de usuarios.
6. **Chat: último mensaje y no leídos.** `GET /chat/sessions` trae `lastMessage { content, kind, createdAt, senderId }`, `unreadCount` y `myRole`. Nuevos: `POST /chat/sessions/:id/read` y `GET /chat/unread-count` → `{ conversations, messages }`. La tienda (dueño + encargados) comparte la marca de lectura; enviar un mensaje también marca como leído.
7. **Talla en el pedido.** `size` opcional en `POST /cart/items`, `POST /orders`, `CartItemEntity` y `OrderTicketEntity`. Obligatoria si el producto tiene tallas; prohibida si no. El mismo producto en otra talla es otro ítem del carrito y otra orden.

## Cambios de forma (revisar en el front)

| Endpoint | Antes | Ahora |
|---|---|---|
| `GET /orders/my-purchases`, `/orders/my-sales` | array, sin paginar por defecto | `{ data, total, page, limit }` (page 1, 20 por página, máx. 100) |
| `GET /support/my-tickets`, `/support/tickets` | array | `{ data, total, page, limit }` (50 por página); en admin cada ticket trae `related { sellerId, storeName, amount, buyerEmail, title }` |
| Acciones del repartidor (`claim`, `pickup`, `start`, `dispatch`, `fail`) | `{ message }` | el envío actualizado (`RiderShipmentDto`) + `message` (+ `shipmentPickedUp` en pickup) |
| `POST /delivery/shipments/:id/deliver` | `{ message, confirmationDeadline }` | `{ message, shipment, confirmationDeadline }` |
| `GET /delivery/available` | sin `dropoff*` | `dropoffAddress`, `dropoffPhone`… y `buyerName` vienen en `null` hasta tomar el envío |
| Acciones de admin de envíos (`assign`, `arrived`, `fail`, `retry`, `return`) | `{ message }` | el envío (`ShipmentEntity` con riders) + `message` |
| `GET /admin/delivery/report` | `riders[]` | `items[]` (con `deliveries`, `pickups`, `dropoffs`, `collectedFees`, `rider`) + `totalFees` |
| `GET /stores/staff/metrics`, `/me/metrics` | `staff[]` | `items[]` (con `displayName`) |
| `PATCH /orders/:id/ready` | `{ message, shipmentReadyForPickup }` | + `order` (con `readyAt`, `readyById`) |
| `POST /featured/placements` | `{ placement, qrData, paymentIntentId, qrExpiresAt }` | + `paymentIntent`; `placement` trae `department`, `refundedAmount`, `product`, `seller` |
| `PATCH /admin/featured/placements/:id/cancel` | `{ message, refunded }` | el destacado + `message` + `refunded` |
| `GET /admin/featured/revenue` | `{ total, count, days[{ day, amount }] }` | `{ from, to, total, count, days[{ date, amount, count }] }` (día en hora de Bolivia) |
| `GET /admin/payment-intents/:id` | `tickets[]` | `reports[]` |
| `POST /admin/payment-intents/:id/verify` | `{ paymentIntentId, result }` | + `message`, `intent` |
| `POST /admin/payment-intents/:id/reject-report` | `{ paymentIntentId, closedTickets }` | + `message` |
| `GET /admin/delivery/riders` | `pending` obligatorio (string) | opcional y booleano |
| `GET /stores/top-rated` | `city` obligatorio | opcional (sin ella: ranking nacional o del departamento) |
| `AdminStatsDto.fundsInEscrow` | string o número 0 | siempre string (`"0"`) |
| `GET /reviews/mine` | solo la reseña | + `product { id, title, imageUrls }`, `size`, `seller` |
| `PATCH /cart/items/:itemId` | no existía | `{ quantity }` → `CartItemEntity` |

## Campos agregados a entidades

- `PaymentIntentEntity`: `buyerId`, `sellerId`, `refundedAmount`, `paidAt`, `createdAt`, `updatedAt` (ya existían en la base; ahora están documentados).
- `ShipmentEntity`: `createdAt`, `updatedAt`, `dropoffLat/Lng`, `proofPhotoUrl`, `carrierReceiptUrl`, `deliveryFeeRefunded`, `pickupRider`, `dropoffRider` (`{ id, displayName, phone, vehicleType, licensePlate }`).
- `OrderTicketEntity`: `size`, `commissionPercentage` (congelado al comprar; el payout lo usa), `readyById`.
- `SaleListItemDto`: `buyer { id, displayName, profilePictureUrl }`, `netAmount`, `readyBy`.
- `SupportTicketEntity`: `resolutionAction`, `resolutionNote`, `refundedAmount`, `resolvedAt`; en PAYMENT `reference`, `receiptUrl`, `note`. `PATCH /support/ticket/:id/resolve` acepta `resolutionNote`.
- `ChatSessionEntity`: `lastBuyerMessageAt`, `buyerLastReadAt`, `storeLastReadAt`.
- `SellerProfile`: `description`.

## Swagger

- Las 56 respuestas que faltaban están declaradas con su DTO (`src/swagger/responses-front.ts`).
- Fechas (`*At`, `from`, `to`…) salen con `format: date-time` y contadores (`quantity`, `page`, `total`, `stockAvailable`…) como `integer` (post-proceso en `swagger.config.ts`). Montos y promedios siguen como string/number.
- `UpsertFeaturedRateDto.maxSlots`: `integer`, nullable.
- El header del webhook aparece una sola vez (`x-signature`).
- `DELETE` de direcciones, encargados y tarifas documentan `MessageResponseDto`.

## Tiempo real

| Evento | A quién | Payload |
|---|---|---|
| `paymentConfirmed` | comprador (o tienda en destacados) | `{ paymentIntentId, purpose, status, paidAt, orderIds }` |
| `newPaidOrder` | tienda de cada orden pagada | igual que `paymentConfirmed` |
| `shipmentUpdated` | comprador y tiendas del envío | `{ shipmentId, paymentIntentId, status, orders[{ id, deliveryStatus }], orderIds, updatedAt }` |
| `inboxMessage` | comprador | mensaje de la tienda, aunque no esté en la sala de la conversación |

Son best-effort: con el socket caído el front sigue con polling (`GET /orders/:id` o `GET /payment-intents/:id`).

## Base de datos

Cambios en `prisma/schema.prisma`: `User.displayName`, `SellerProfile.description`, `CartItem.size` (se quitó el único `cartId+productId`), `OrderTicket.size/commissionPercentage/readyById`, `Shipment.deliveryFeeRefunded`, `ChatSession.buyerLastReadAt/storeLastReadAt`, campos de resolución en `SupportTicket`, tablas `Favorite` y `UserDevice` (enum `DevicePlatform`).

- **Base existente:** `npx prisma db push` o `psql "$DATABASE_URL" -f prisma/sql/2026-10-05-integracion-front.sql` (idempotente).
- **Base nueva:** `npx prisma db push`, o `npm run db:migration:init` + `npm run db:deploy`.
- Siempre: `npx prisma generate` antes de compilar.

## Staging

```env
ESCROW_CONFIRMATION_HOURS=1   # el pago se libera 1 h después de la entrega (prod: 24)
SEED_TEST_ACCOUNTS=true       # crea las cuentas de prueba con `npx prisma db seed`
SEED_TEST_PASSWORD=Jota12345! # opcional (es el valor por defecto)
```

El cron que libera el escrow ahora corre cada 10 minutos (antes cada hora), así la liberación con 1 h se prueba sin esperar.

Cuentas que crea el seed (login por celular, contraseña `SEED_TEST_PASSWORD`):

| Rol | Correo | Celular | Notas |
|---|---|---|---|
| Admin + soporte | admin@jota.test | +59170000001 | |
| Comprador | comprador@jota.test | +59170000002 | direcciones en La Paz (por defecto) y Santa Cruz |
| Tienda (La Paz) | tienda@jota.test | +59170000003 | KYC aprobado, cuenta bancaria, recojo, productos con tallas |
| Encargado | encargado@jota.test | +59170000004 | de la tienda de La Paz, puede preparar pedidos |
| Tienda (Santa Cruz) | tienda.scz@jota.test | +59170000005 | para probar envíos interciudad |
| Repartidor La Paz | repartidor.lpz@jota.test | +59170000006 | |
| Repartidor El Alto | repartidor.elalto@jota.test | +59170000007 | misma zona que La Paz |
| Repartidor Santa Cruz | repartidor.scz@jota.test | +59170000008 | entrega final de interciudad |

Tarifas cargadas: delivery general 15 Bs, El Alto 12 Bs, Santa Cruz 15 Bs; interciudad entre los 7 departamentos principales 25 + 10 Bs (2 días); destacados 10 Bs/día (producto) y 20 Bs/día (tienda).

## Pendiente (fuera de este cambio)

- Envío real de notificaciones push con FCM (los tokens ya se guardan).
- Cambiar celular o correo con sesión iniciada.
- Revocar JWT al cambiar la contraseña (hoy el token sigue válido hasta vencer).
