# 06 · Pantallas por rol y qué endpoints usa cada una

Lo marcado **(v4)** es nuevo o cambió desde v3; el detalle está en [08-cambios-desde-v3.md](08-cambios-desde-v3.md).

## Público (sin sesión)

| Pantalla | Endpoints |
|---|---|
| Portada | `GET /home/featured?type=products`, `GET /home/featured?type=stores`, `GET /categories` |
| Búsqueda / catálogo | `GET /products?q=&department=&city=&categoryId=&subcategoryId=&sort=&page=` (o `cursor`) |
| Detalle de producto | `GET /products/:id`, `GET /offers/product/:id`, `GET /reviews/product/:productId`, `POST /analytics/views { type: "PRODUCT", id }` |
| Página de tienda | `GET /stores/:sellerId`, `GET /stores/:sellerId/catalog?groupBy=day&cursor=`, `GET /reviews/seller/:sellerId`, `POST /analytics/views { type: "STORE", id }` |
| Ranking de tiendas | `GET /stores/top-rated?city=` (`city` opcional) |
| Planes **(v4)** | `GET /plans` (opciones y beneficios) |
| Registro / login | `POST /auth/register`, `POST /auth/login`, `POST /auth/2fa/verify` |
| Recuperar contraseña | `POST /auth/forgot-password`, `POST /auth/reset-password` |
| Zonas y mapa **(v4)** | `GET /delivery-zones?department=&city=`, `GET /config/maps` |

## Comprador (`BUYER`)

| Pantalla | Endpoints |
|---|---|
| Mi cuenta | `GET /users/me`, `PATCH /users/me` (nombre, foto, preferencias), `POST /auth/change-password`, `POST /users/export-data`, `POST /users/delete-account` |
| Favoritos | `GET /users/me/favorites`, `GET /users/me/favorites/ids`, `POST /users/me/favorites`, `DELETE /users/me/favorites/:productId`, `POST /users/me/favorites/sync` (al iniciar sesión) |
| Push | `POST /users/me/devices` (al iniciar sesión), `DELETE /users/me/devices/:token` (al cerrar sesión) |
| Direcciones **(v4)** | `GET /delivery-zones` → `GET /users/me/addresses` (avisar si `needsUpdate`), `POST /users/me/addresses { zoneId, lat, lng, phone, reference?, label?, receptionFrom?, receptionTo? }`, `PATCH /users/me/addresses/:id`, `DELETE /users/me/addresses/:id` |
| Carrito | `GET /cart`, `POST /cart/items { productId, quantity, size? }`, `PATCH /cart/items/:itemId { quantity }`, `DELETE /cart/items/:itemId` |
| Checkout **(v4)** | Elegir dirección → `POST /cart/quote { addressId, deliveryType?, receptionFrom?, receptionTo? }` o `POST /orders/quote { productId, quantity, size?, addressId, deliveryType?, … }` → selector STANDARD / PRIORITY con `deliveryOptions`, resumen con tarifa de servicio y fecha estimada → `POST /cart/checkout` o `POST /orders` con los mismos campos |
| Pagar con QR | Mostrar `qrData` y cuenta regresiva; evento `paymentConfirmed` o `GET /payment-intents/:id` cada 3–5 s; reabrir la pantalla con `GET /payment-intents/:id`; `POST /orders/:id/cancel` |
| QR vencido «ya pagué» | `GET /payment-intents/me/last-expired` → `POST /storage/upload` (comprobante, context `documents`) → `POST /payment-intents/:id/report-payment` |
| Mis compras | `GET /orders/my-purchases?page=&limit=` (agrupar por `paymentIntentId`), `GET /payment-intents/:id`, `GET /orders/:id` |
| Seguimiento **(v4)** | `GET /shipments/:id/tracking` (estado, línea de tiempo, repartidor, «faltan N paradas», posición en vivo) · Socket `trackShipment` → `trackingSnapshot`, `riderLocationUpdated`, `deliveryProgress`, `riderNear`, `riderArrived` · `GET /shipments/:id/custody` |
| Recibir el pedido **(v4)** | `GET /orders/:orderId/delivery-qr` (QR de un solo uso, 10 min; con el envío `IN_TRANSIT`) · respaldo: `GET /orders/:id/delivery-code` (PIN) |
| Después de recibir | `POST /orders/:id/confirm-receipt`, `POST /orders/:id/dispute { reason }`, `GET /support/my-tickets` |
| Reseñar | `POST /reviews/order/:orderId`, `GET /reviews/mine`, `PATCH /reviews/:id`, `DELETE /reviews/mine/:id` |
| Chat | `POST /chat/sessions { productId }`, `GET /chat/sessions?role=buyer`, `GET /chat/unread-count`, `POST /chat/sessions/:id/read`, `GET /chat/sessions/:sessionId/messages`, Socket.IO (`inboxMessage`) o `POST /chat/sessions/:id/messages` |
| Notificaciones | `GET /notifications?limit=1` (badge), `GET /notifications/history`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` (nuevo `type: DELIVERY`) |
| Abrir mi tienda | `POST /users/upgrade-to-seller` → `GET /users/me` |
| Ser repartidor **(v4)** | `GET /delivery/application`, `PUT /delivery/application`, identidad con `purpose: 'RIDER'`, `POST /delivery/application/submit` |

## Tienda: dueño (`SELLER`)

| Pantalla | Endpoints |
|---|---|
| Onboarding **(v4)** | `PATCH /stores/profile` (datos, `description`, **zona + pin de recojo**: `pickupZoneId`, `pickupLat`, `pickupLng`, `pickupReference`, `pickupPhone`, `pickupHours`; respuesta automática) · identidad (abajo) · `PATCH /stores/bank-details`, `GET /stores/bank-details` · `GET /users/me` (`kycStatus`, `hasBankAccount`, `hasPickupLocation`, `plan`, `planTerms`) |
| Identidad **(v4)** | `POST /identity/verifications { purpose: 'SELLER', ciNumber, consent: true }` → `PUT /identity/verifications/:id/documents/CI_FRONT\|CI_BACK\|SELFIE` → `POST /identity/verifications/:id/submit` · `GET /identity/verifications/me` |
| Seguridad | `POST /auth/2fa/generate`, `POST /auth/2fa/enable`, `POST /auth/2fa/disable` |
| Mis productos | `GET /products/mine?status=` (con `costPrice`, `unitNet`, `unitProfit`, `marginPercent`), `GET /categories/subcategories/:id/measurement-fields` (`requiresMeasurements`), `POST /storage/upload-multiple`, `POST /products`, `PATCH /products/:id`, `PATCH /products/:id/status`, `DELETE /products/:id` |
| Ofertas | `POST /offers`, `GET /offers/mine`, `PATCH /offers/:id/cancel` |
| Ventas | `GET /orders/my-sales?page=&limit=&deliveryType=` (con `profit`, `unitCost`, `costAmount`), `GET /orders/:id`, `PATCH /orders/:id/ready`; eventos `newPaidOrder` y `shipmentUpdated` |
| Etiqueta del paquete **(v4)** | `GET /orders/:orderId/label` (`labelSvg` para imprimir) · `?reprint=true` |
| Recojo en vivo **(v4)** | Socket `riderLocationUpdated` (`type: 'PICKUP'`), `riderNear`, `riderArrived` · `GET /shipments/:id/tracking` |
| Ganancias **(v4)** | `GET /stores/me/earnings?from=&to=&groupBy=day\|month` (403 sin el beneficio `EARNINGS_REPORT`) |
| Mi plan **(v4)** | `GET /plans`, `GET /stores/me/subscription`, `POST /stores/me/subscription { planOptionId }` (QR), `POST /stores/me/subscription/renew`, `PATCH /stores/me/subscription { autoRenew?, cancelAtPeriodEnd? }`, `DELETE /stores/me/subscription/pending` |
| Premios de destacado **(v4)** | `GET /featured/credits`, `POST /featured/credits/:id/redeem { productId, startsAt? }` |
| Encargados | `GET /stores/staff`, `POST /stores/staff`, `PATCH /stores/staff/:id`, `DELETE /stores/staff/:id`, `GET /stores/staff/metrics?from=&to=&granularity=hour\|day` |
| Bandeja de chat | `GET /chat/sessions?role=seller&stage=`, `GET /chat/sessions/counts?role=seller`, `GET /chat/unread-count?role=seller`, `POST /chat/sessions/:id/read`, Socket.IO (`newChatSession`, `storeMessage`) |
| Destacados | `GET /featured/rates`, `GET /featured/availability`, `POST /featured/placements`, `GET /featured/placements/mine`; QR vencido: `/payment-intents/*` |
| Cobros | `GET /payments/my-payouts` |
| Reseñas recibidas | `GET /reviews/seller/:sellerId`, `POST /reviews/:id/reply`, `POST /support` (reportar) |

## Tienda: encargado (`STORE_MANAGER`)

| Pantalla | Endpoints |
|---|---|
| Bandeja de chat | `GET /chat/sessions?role=seller`, `GET /chat/unread-count?role=seller`, `POST /chat/sessions/:id/read`, `GET /chat/sessions/:sessionId/messages`, Socket.IO (`joinChat`, `sendMessage`, recibe `newChatSession` y `storeMessage`) |
| Pedidos | `GET /orders/my-sales` (sin costo ni ganancia), `PATCH /orders/:id/ready` (solo con `canPrepareOrders`), `GET /orders/:orderId/label` |
| Mi desempeño | `GET /stores/staff/me/metrics` |

## Repartidor (`DELIVERY`)

El flujo depende de `deliveryProfile.riderType`.

**Prioritario (`PRIORITY`)**

| Pantalla | Endpoints |
|---|---|
| Pool de mi zona | `GET /delivery/available` (prioritarios primero; sin datos del comprador), `POST /delivery/shipments/:id/claim` |
| Mis envíos | `GET /delivery/shipments?status=`, `GET /delivery/shipments/:id` |
| Recojo en la tienda **(v4)** | `POST /handoffs/scan { code, lat, lng }` (etiqueta) · manual: `POST /delivery/orders/:orderId/pickup` |
| Salida | `POST /delivery/shipments/:id/start` |
| Entrega **(v4)** | `POST /handoffs/scan` (QR del comprador) · PIN: `POST /storage/upload` (foto opcional) → `POST /delivery/shipments/:id/deliver { code, proofPhotoUrl? }` · `POST /delivery/shipments/:id/fail { reason }` |
| Ubicación **(v4)** | Socket `riderLocation` cada 5–10 s · `POST /delivery/location { points }` al recuperar señal |

**Estándar (`STANDARD`)** **(v4)**

| Pantalla | Endpoints |
|---|---|
| Rutas disponibles | `GET /delivery/runs/available`, `POST /delivery/runs/:id/accept` |
| Mis rutas | `GET /delivery/runs` (`?all=true` con terminadas), `GET /delivery/runs/:id` (paradas en orden, zona y color, ETA, `geometry`) |
| Cargar en el depósito (entrega) | `POST /handoffs/scan` por cada etiqueta → `LOADED_FOR_DELIVERY` |
| Iniciar | `POST /delivery/runs/:id/start` |
| Recoger en tiendas (recojo) | `POST /handoffs/scan` por cada etiqueta → `STORE_PICKUP` · `POST /delivery/runs/:id/stops/:stopId/fail { reason }` |
| Entregar | `POST /handoffs/scan` (QR del comprador) → `DELIVERED` · PIN: `POST /delivery/shipments/:id/deliver` · `POST /delivery/shipments/:id/fail` |
| «Llegué» | `POST /delivery/runs/:id/stops/:stopId/arrived` |
| Ubicación | Socket `riderLocation` · `POST /delivery/location` |

## Operador del depósito (`WAREHOUSE_OPERATOR`) **(v4)**

| Pantalla | Endpoints |
|---|---|
| Mi depósito | `GET /warehouse/me` |
| Recepción | `POST /handoffs/scan { code }` → `WAREHOUSE_RECEIVED` (`shelfCode`, `zone`) · manual: `POST /warehouse/receive { orderId }` |
| Inventario por zona | `GET /warehouse/inventory` (`zones[]`, `shipments[]` con `shelfCode` y `nextStep`) |
| Faltantes | `GET /warehouse/discrepancies` |
| Despacho interciudad | `POST /warehouse/shipments/:id/dispatch { carrierName, carrierTrackingCode?, carrierReceiptUrl? }` |
| Rutas | `POST /warehouse/runs/generate { types? }`, `GET /warehouse/runs?status=&type=&date=` |
| Historial de un envío | `GET /shipments/:id/custody` |

## Admin (`ADMIN`)

| Pantalla | Endpoints |
|---|---|
| Panel | `GET /support/stats` |
| Usuarios | `GET /admin/users`, `PATCH /admin/users/:userId/status`, `PATCH /admin/users/:userId/strikes/reset` |
| Identidad **(v4)** | `GET /admin/identity/verifications?status=&purpose=`, `GET /admin/identity/verifications/:id`, `POST /admin/identity/verifications/:id/decision` · (viejo) `GET /admin/kyc-pending`, `PATCH /admin/kyc/:sellerId` |
| Repartidores | `POST /admin/delivery/riders`, `GET /admin/delivery/riders`, `PATCH /admin/delivery/riders/:id` (incluye `riderType` **(v4)**) |
| Solicitudes de repartidor **(v4)** | `GET /admin/delivery/applications?status=`, `POST /admin/delivery/applications/:id/approve`, `PATCH /admin/delivery/applications/:id/reject { reason, needsChanges? }` |
| Zonas **(v4)** | `GET/POST /admin/delivery-zones`, `GET/PATCH/DELETE /admin/delivery-zones/:id` |
| Depósitos **(v4)** | `GET/POST /admin/warehouses`, `GET/PATCH /admin/warehouses/:id`, `POST /admin/warehouses/:id/staff`, `DELETE /admin/warehouses/:id/staff/:staffId` |
| Rutas y mapa **(v4)** | `GET /admin/delivery/runs`, `GET /admin/delivery/runs/:id`, `PATCH /admin/delivery/runs/:id/rider`, `POST /admin/delivery/runs/:id/cancel`, `GET /admin/delivery/map` · generar fuera de horario: `POST /warehouse/runs/generate?warehouseId=&force=true` |
| Tarifas de envío | `GET/POST /admin/delivery/rates` (con `priorityFee`), `DELETE /admin/delivery/rates/:id`, `GET/POST /admin/delivery/intercity-rates`, `DELETE /admin/delivery/intercity-rates/:id` |
| Envíos | `GET /admin/delivery/shipments?deliveryType=`, `PATCH /admin/delivery/shipments/:id/assign`, `POST .../arrived`, `POST .../fail`, `POST .../retry`, `POST .../return` |
| Liquidación de repartidores | `GET /admin/delivery/report?from=&to=` (con `byDeliveryType`) |
| Pagos por verificar | `GET /support/tickets?entityType=PAYMENT`, `GET /admin/payment-intents/:id`, `POST /admin/payment-intents/:id/verify`, `POST /admin/payment-intents/:id/reject-report` |
| Destacados | `GET/POST /admin/featured/rates`, `DELETE /admin/featured/rates/:id`, `GET /admin/featured/placements`, `PATCH /admin/featured/placements/:id/cancel`, `GET /admin/featured/revenue`, `GET /admin/featured/credits` **(v4)** |
| Planes **(v4)** | `GET/POST /admin/plans`, `GET/PATCH/DELETE /admin/plans/:id`, `POST /admin/plans/:id/options`, `DELETE /admin/plans/:id/options/:optionId`, `GET /admin/plans/subscriptions`, `GET /admin/plans/revenue?from=&to=`, `POST /admin/plans/sellers/:sellerId/assign` |
| Catálogo | `POST/PATCH/DELETE /categories…` (con medidas y `requiresMeasurements`), `POST /products/reindex`, `DELETE /reviews/:id` |
| Soporte y disputas | `GET /support/tickets?status=&entityType=&page=`, `PATCH /support/ticket/:id/resolve { …, resolutionNote? }`, `PATCH /admin/orders/:orderId/resolve-dispute` |
| Auditoría | `GET /admin/audit-logs` |
