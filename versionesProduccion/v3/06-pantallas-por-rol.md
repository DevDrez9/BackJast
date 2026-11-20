# 06 · Pantallas por rol y qué endpoints usa cada una

## Público (sin sesión)

| Pantalla | Endpoints |
|---|---|
| Portada | `GET /home/featured?type=products`, `GET /home/featured?type=stores`, `GET /categories` |
| Búsqueda / catálogo | `GET /products?q=&department=&city=&categoryId=&subcategoryId=&sort=&page=` (o `cursor`) |
| Detalle de producto | `GET /products/:id`, `GET /offers/product/:id`, `GET /reviews/product/:productId`, `POST /analytics/views { type: "PRODUCT", id }` |
| Página de tienda | `GET /stores/:sellerId`, `GET /stores/:sellerId/catalog?groupBy=day&cursor=`, `GET /reviews/seller/:sellerId`, `POST /analytics/views { type: "STORE", id }` |
| Ranking de tiendas | `GET /stores/top-rated?city=` (`city` opcional) |
| Registro / login | `POST /auth/register`, `POST /auth/login`, `POST /auth/2fa/verify` |
| Recuperar contraseña | `POST /auth/forgot-password`, `POST /auth/reset-password` |

## Comprador (`BUYER`)

| Pantalla | Endpoints |
|---|---|
| Mi cuenta | `GET /users/me`, `PATCH /users/me` (nombre, foto, preferencias), `POST /auth/change-password`, `POST /users/export-data`, `POST /users/delete-account` |
| Favoritos | `GET /users/me/favorites`, `GET /users/me/favorites/ids`, `POST /users/me/favorites`, `DELETE /users/me/favorites/:productId`, `POST /users/me/favorites/sync` (al iniciar sesión) |
| Push | `POST /users/me/devices` (al iniciar sesión), `DELETE /users/me/devices/:token` (al cerrar sesión) |
| Direcciones | `GET /users/me/addresses`, `POST /users/me/addresses`, `PATCH /users/me/addresses/:id`, `DELETE /users/me/addresses/:id` |
| Carrito | `GET /cart`, `POST /cart/items { productId, quantity, size? }`, `PATCH /cart/items/:itemId { quantity }`, `DELETE /cart/items/:itemId` |
| Checkout | Elegir dirección → `POST /cart/quote { addressId }` o `POST /orders/quote { productId, quantity, size?, addressId }` (resumen con envío y errores) → `POST /cart/checkout { addressId }` o `POST /orders { productId, quantity, size?, addressId }` |
| Pagar con QR | Mostrar `qrData` y cuenta regresiva; evento `paymentConfirmed` o `GET /payment-intents/:id` cada 3–5 s; reabrir la pantalla con `GET /payment-intents/:id`; `POST /orders/:id/cancel` |
| QR vencido «ya pagué» | `GET /payment-intents/me/last-expired` → `POST /storage/upload` (comprobante, context `documents`) → `POST /payment-intents/:id/report-payment` |
| Mis compras | `GET /orders/my-purchases?page=&limit=` (`{ data, total, page, limit }`, con tienda; agrupar por `paymentIntentId`), `GET /payment-intents/:id`, `GET /orders/:id` |
| Seguimiento y entrega | `GET /orders/:id` (estado del envío, `pickupRider`/`dropoffRider`, plazo), evento `shipmentUpdated`, `GET /orders/:id/delivery-code` (PIN) |
| Después de recibir | `POST /orders/:id/confirm-receipt`, `POST /orders/:id/dispute { reason }`, `GET /support/my-tickets` |
| Reseñar | `POST /reviews/order/:orderId`, `GET /reviews/mine`, `PATCH /reviews/:id`, `DELETE /reviews/mine/:id` |
| Chat | `POST /chat/sessions { productId }`, `GET /chat/sessions?role=buyer`, `GET /chat/unread-count`, `POST /chat/sessions/:id/read`, `GET /chat/sessions/:sessionId/messages`, Socket.IO (`inboxMessage`) o `POST /chat/sessions/:id/messages` |
| Notificaciones | `GET /notifications?limit=1` (badge), `GET /notifications/history`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` |
| Abrir mi tienda | `POST /users/upgrade-to-seller` → `GET /users/me` |

## Tienda: dueño (`SELLER`)

| Pantalla | Endpoints |
|---|---|
| Onboarding | `PATCH /stores/profile` (datos, `description`, **dirección de recojo**, respuesta automática; devuelve el perfil propio completo), `POST /auth/kyc/upload`, `PATCH /stores/bank-details`, `GET /stores/bank-details`, `GET /users/me` (estado) |
| Seguridad | `POST /auth/2fa/generate`, `POST /auth/2fa/enable`, `POST /auth/2fa/disable` |
| Mis productos | `GET /products/mine?status=`, `GET /categories/subcategories/:id/measurement-fields`, `POST /storage/upload-multiple`, `POST /products`, `PATCH /products/:id`, `PATCH /products/:id/status`, `DELETE /products/:id` |
| Ofertas | `POST /offers`, `GET /offers/mine`, `PATCH /offers/:id/cancel` |
| Ventas | `GET /orders/my-sales?page=&limit=` (`{ data, total, page, limit }`, con `buyer.displayName`, talla, `netAmount`, `readyBy`), `GET /orders/:id`, `PATCH /orders/:id/ready`; eventos `newPaidOrder` y `shipmentUpdated` |
| Encargados | `GET /stores/staff`, `POST /stores/staff`, `PATCH /stores/staff/:id`, `DELETE /stores/staff/:id`, `GET /stores/staff/metrics?from=&to=&granularity=hour\|day` |
| Bandeja de chat | `GET /chat/sessions?role=seller&stage=` (`lastMessage`, `unreadCount`), `GET /chat/sessions/counts?role=seller`, `GET /chat/unread-count?role=seller`, `POST /chat/sessions/:id/read`, Socket.IO (`newChatSession`, `storeMessage`) |
| Destacados | `GET /featured/rates`, `GET /featured/availability`, `POST /featured/placements`, `GET /featured/placements/mine`; QR vencido: `/payment-intents/*` |
| Cobros | `GET /payments/my-payouts` |
| Plan | `GET /stores/subscription/plans`, `POST /stores/subscription/upgrade` |
| Reseñas recibidas | `GET /reviews/seller/:sellerId`, `POST /reviews/:id/reply`, `POST /support` (reportar) |

## Tienda: encargado (`STORE_MANAGER`)

| Pantalla | Endpoints |
|---|---|
| Bandeja de chat | `GET /chat/sessions?role=seller`, `GET /chat/unread-count?role=seller`, `POST /chat/sessions/:id/read`, `GET /chat/sessions/:sessionId/messages`, Socket.IO (`joinChat`, `sendMessage`, recibe `newChatSession` y `storeMessage`) |
| Pedidos | `GET /orders/my-sales`, `PATCH /orders/:id/ready` (solo con `canPrepareOrders`) |
| Mi desempeño | `GET /stores/staff/me/metrics` |

## Repartidor (`DELIVERY`)

| Pantalla | Endpoints |
|---|---|
| Pool de mi zona | `GET /delivery/available` (sin dirección del comprador), `POST /delivery/shipments/:id/claim` (devuelve el envío) |
| Mis envíos | `GET /delivery/shipments?status=`, `GET /delivery/shipments/:id` |
| Recojo en tiendas | `POST /delivery/orders/:orderId/pickup` (una vez por tienda) |
| Salida | `POST /delivery/shipments/:id/start` (local) · `POST /delivery/shipments/:id/dispatch` (interciudad) |
| Entrega | `POST /storage/upload` (foto opcional) → `POST /delivery/shipments/:id/deliver { code, proofPhotoUrl? }` · `POST /delivery/shipments/:id/fail { reason }` |

## Admin (`ADMIN`)

| Pantalla | Endpoints |
|---|---|
| Panel | `GET /support/stats` |
| Usuarios | `GET /admin/users`, `PATCH /admin/users/:userId/status`, `PATCH /admin/users/:userId/strikes/reset` |
| KYC | `GET /admin/kyc-pending`, `PATCH /admin/kyc/:sellerId` |
| Repartidores | `POST /admin/delivery/riders`, `GET /admin/delivery/riders`, `PATCH /admin/delivery/riders/:id` |
| Tarifas de envío | `GET/POST /admin/delivery/rates`, `DELETE /admin/delivery/rates/:id`, `GET/POST /admin/delivery/intercity-rates`, `DELETE /admin/delivery/intercity-rates/:id` |
| Envíos | `GET /admin/delivery/shipments`, `PATCH /admin/delivery/shipments/:id/assign`, `POST .../arrived`, `POST .../fail`, `POST .../retry`, `POST .../return` |
| Liquidación de repartidores | `GET /admin/delivery/report?from=&to=` |
| Pagos por verificar | `GET /support/tickets?entityType=PAYMENT`, `GET /admin/payment-intents/:id`, `POST /admin/payment-intents/:id/verify`, `POST /admin/payment-intents/:id/reject-report` |
| Destacados | `GET/POST /admin/featured/rates`, `DELETE /admin/featured/rates/:id`, `GET /admin/featured/placements`, `PATCH /admin/featured/placements/:id/cancel`, `GET /admin/featured/revenue` |
| Catálogo | `POST/PATCH/DELETE /categories…` (con medidas), `POST /products/reindex`, `DELETE /reviews/:id` |
| Planes | `POST /admin/subscriptions`, `PATCH /admin/subscriptions/:id` |
| Soporte y disputas | `GET /support/tickets?status=&entityType=&page=` (paginado, con `related { storeName, amount, buyerEmail, title }`), `PATCH /support/ticket/:id/resolve { …, resolutionNote? }`, `PATCH /admin/orders/:orderId/resolve-dispute` |
| Auditoría | `GET /admin/audit-logs` |
