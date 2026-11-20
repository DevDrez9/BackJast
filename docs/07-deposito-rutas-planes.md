# 07 · Depósito, rutas, custodia QR, rastreo, identidad, planes y tarifa de servicio

Cambios del 2026-10-13. Referencia exacta de cada endpoint: `docs/openapi.json` (regenerado) o Swagger en `/api/docs`.

## 1. Resumen

| Función | Qué hace |
|---|---|
| **+1 Bs por producto** | Tarifa de servicio de la plataforma: 1 Bs por producto distinto del checkout (la cantidad y la talla no suman). No se devuelve en disputas. |
| **Planes** | El admin arma planes con opciones `NONE` (solo comisión), `MONTHLY` y `ANNUAL`, cada una con su precio y su comisión. Cobro por QR, renovación, gracia y plan de respaldo. |
| **Depósito** | Todo pedido **estándar** pasa por el depósito de su zona: recojo en rutas → recepción y estante → ruta de entrega (o transporte interciudad). |
| **Prioritario** | Un paquete (una sola tienda), directo tienda → comprador, sin depósito. Lo toman repartidores `PRIORITY` del pool. |
| **Rutas** | El back genera las rutas estándar (Mapbox, o un proveedor local mientras no haya token). Ventana: mañana hasta las 15:00; en el corte se genera la última ronda. |
| **QR de custodia** | Etiqueta cifrada del paquete y QR dinámico del comprador (un solo uso, 10 min). Un solo endpoint de escaneo. |
| **Rastreo en vivo** | Posición del repartidor por socket, ETA, "faltan N paradas". |
| **Avisos de llegada** | "Está cerca", "Llegó" (tienda y comprador), por socket, in-app y push (FCM). |
| **Identidad** | Rostro + carnet para vendedores y repartidores. Los vendedores ya aprobados no se vuelven a verificar. |
| **Registro de repartidores** | Misma documentación que el vendedor + datos del vehículo. El admin aprueba. |

## 2. Migración de la base

```bash
psql "$DATABASE_URL" -f prisma/sql/2026-10-13-deposito-rutas-planes-identidad.sql
npx prisma generate
```

El SQL es idempotente y **migra los planes viejos**: `tierName` → `code`/`name`; `monthlyCost`/`annualCost`/`commissionPercentage` → opciones (`PlanOption`); suscripciones pagadas con el flujo viejo → `SellerSubscription` mensual de 1 mes desde el último pago. Después:

1. Crear el depósito de cada zona con envíos estándar (`POST /admin/warehouses`). **Sin depósito en la zona de la tienda, el delivery estándar no se cotiza** (`deliveryOptions[0].available=false` con el motivo).
2. Agregar los operadores del depósito (`POST /admin/warehouses/:id/staff`).
3. Revisar planes y opciones en `/admin/plans`.
4. Marcar el tipo de cada repartidor (`PATCH /admin/delivery/riders/:id { riderType }`): `PRIORITY` o `STANDARD`.
5. Al arrancar, el back migra solo a los vendedores con KYC aprobado como verificación de identidad `isLegacy` (no se les pide nada).

Staging: `SEED_TEST_ACCOUNTS=true npx prisma db seed` crea los depósitos LPZ y SCZ, el operador `deposito@jota.test`, `repartidor.lpz` (PRIORITY), `repartidor.elalto` (STANDARD) y tiendas con suscripción OFICIAL anual.

## 3. Variables de entorno nuevas

| Variable | Para qué | Por defecto |
|---|---|---|
| `SERVICE_FEE_PER_PRODUCT` | Tarifa de servicio por producto distinto (Bs) | `1` |
| `DEFAULT_COMMISSION_PERCENTAGE` | Comisión si ningún plan tiene opción NONE | `5` |
| `SUBSCRIPTION_GRACE_DAYS` | Días de gracia al vencer sin renovar | `5` |
| `MAPBOX_SECRET_TOKEN` | Token **secreto** (servidor) para rutas y ETA. Sin él se usa el proveedor LOCAL | — |
| `MAPBOX_PUBLIC_TOKEN` | Token **público** (restringido por URL) para los mapas del front; sale en `GET /config/maps` | — |
| `MAPBOX_OPTIMIZATION_V2` | `true` cuando Mapbox habilite la beta v2 (toda la flota en un problema) | `false` |
| `MAPBOX_PROFILE` | `mapbox/driving` o `mapbox/driving-traffic` | `mapbox/driving` |
| `MAPBOX_STYLE_URL` | Estilo del mapa para el front | `mapbox://styles/mapbox/streets-v12` |
| `DELIVERY_AVG_SPEED_KMH` / `ROUTING_ROAD_FACTOR` | Proveedor local: velocidad y factor de calle | `20` / `1.35` |
| `RUN_STOP_SERVICE_SECONDS` | Tiempo por parada para los ETA | `300` |
| `QR_ENCRYPTION_KEYS` / `QR_ENCRYPTION_KID` | Claves de los QR (`k2:<clave>,k1:<vieja>`) y la vigente. Sin ellas se deriva de `ENCRYPTION_SECRET` (solo desarrollo) | — |
| `DELIVERY_QR_TTL_SECONDS` | Vida del QR de entrega del comprador | `600` |
| `ARRIVAL_NEAR_METERS` / `ARRIVAL_NEAR_SECONDS` / `ARRIVAL_ARRIVED_METERS` | Umbrales de "cerca" y "llegó" | `500` / `300` / `100` |
| `TRACK_RETENTION_DAYS` | Días que se guardan los puntos de rastreo | `60` |
| `WAREHOUSE_MISSING_HOURS` | Horas para marcar un recogido como faltante | `6` |
| `FCM_SERVICE_ACCOUNT_JSON` (o `FCM_PROJECT_ID` + `FCM_CLIENT_EMAIL` + `FCM_PRIVATE_KEY`) | Push con Firebase (API HTTP v1). Sin esto el push queda apagado | — |
| `IDENTITY_PROVIDER` | `MANUAL` (revisión del admin) o `HTTP` (proveedor KYC externo) | `MANUAL` |
| `IDENTITY_PROVIDER_URL` / `IDENTITY_PROVIDER_API_KEY` | Proveedor HTTP | — |
| `IDENTITY_FACE_MATCH_MIN` / `IDENTITY_LIVENESS_MIN` / `IDENTITY_GRAY_MARGIN` | Umbrales del proveedor | `0.9` / `0.9` / `0.1` |
| `IDENTITY_HASH_SECRET` | Secreto del HMAC del CI (por defecto `ENCRYPTION_SECRET`) | — |
| `IDENTITY_MEDIA_RETENTION_DAYS` | Días tras la decisión para borrar las fotos | `30` |

**Mapbox, para cuando se tenga el token:** poner `MAPBOX_SECRET_TOKEN` y `MAPBOX_PUBLIC_TOKEN` y reiniciar. No hay que tocar código. El log de arranque y `GET /config/maps` dicen qué proveedor está activo. Si Mapbox falla en una llamada, el back responde con el proveedor local y lo deja en el log.

## 4. Tarifa de servicio (+1 Bs por producto)

- Se cobra **1 Bs por producto distinto** del checkout: 3 unidades del mismo producto = 1 Bs; dos tallas del mismo producto = 1 Bs; 2 productos = 2 Bs.
- **No** se suma al precio del catálogo: va como línea aparte.
- `POST /cart/quote` y `POST /orders/quote` devuelven `serviceFeeAmount`, `serviceFeePerProduct` e `items[].serviceFee`. `deliveryOptions[].totalAmount` y `totalAmount` ya la incluyen.
- `PaymentIntent.serviceFeeAmount` y `OrderTicket.serviceFeeAmount` (1 en la primera orden de cada producto, 0 en las demás).
- La orden (`OrderTicket.totalAmount`) sigue siendo solo productos: el payout del vendedor no cambia.
- **Disputas:** el tope de reembolso es lo cobrado menos la tarifa. Un QR pagado que nunca se convirtió en compra (vencido, cancelado) se devuelve completo.

## 5. Planes y suscripciones

### Modelo

- **Plan** (`SubscriptionPlan`): `code`, `name`, límites (`salesLimitPerPeriod`, `activeProductsLimit`, `null` = sin límite), `isPublic`, `isDefault`, `fallbackPlanId` (a qué plan cae al vencer).
- **Opción** (`PlanOption`): `billingPeriod` (`NONE` / `MONTHLY` / `ANNUAL`), `price`, `commissionPercentage`.
- **Suscripción** (`SellerSubscription`): `PENDING_PAYMENT` → `ACTIVE` → `GRACE` → `EXPIRED` (o `CANCELLED`), con `priceSnapshot` y `commissionSnapshot`.

| Caso | Configuración |
|---|---|
| Sin suscripción, comisión alta | Plan por defecto con opción `NONE` (precio 0, p. ej. 12 %) |
| Mensual + comisión | Opción `MONTHLY` (precio, p. ej. 6 %) |
| Anual con comisión más baja | Opción `ANNUAL` del mismo plan (p. ej. 3 %) |
| Solo suscripción | Opción con comisión 0 % |
| Comisión distinta al vencer | `fallbackPlanId` → plan con su opción NONE |

### Regla de la comisión

Suscripción `ACTIVE`/`GRACE` → su `commissionSnapshot`. Sin suscripción → la opción `NONE` del plan de la tienda (o la del plan por defecto). Se congela en `OrderTicket.commissionPercentage` al hacer el checkout.

### Flujo

- `GET /plans` → planes públicos con sus opciones.
- `POST /stores/me/subscription { planOptionId }` → opción paga: QR (`payment.qrData`). Subir de plan es inmediato (sin prorrateo). Bajar de plan queda programado al fin del período. Opción NONE: cambio inmediato.
- `GET /stores/me/subscription` → `terms` (plan y comisión vigentes), `current`, `pending`.
- `POST /stores/me/subscription/renew` → QR de renovación. El período nuevo empieza al terminar el actual.
- `PATCH /stores/me/subscription { autoRenew, cancelAtPeriodEnd }`, `DELETE /stores/me/subscription/pending`.
- Avisos 7 días y 1 día antes. Al vencer con renovación automática → `GRACE` (`SUBSCRIPTION_GRACE_DAYS`); sin pago → `EXPIRED` y la tienda pasa al plan de respaldo o al plan por defecto.
- El pago llega por el mismo webhook (`PaymentIntent.purpose = SUBSCRIPTION`). Los pagos tardíos y la verificación manual del admin funcionan igual que en los checkouts.
- Si el admin cambia el precio o la comisión de un período, se crea una opción nueva: las suscripciones vigentes conservan su snapshot hasta renovar.

**Admin:** `/admin/plans` (CRUD, `POST /:id/options`, `DELETE /:id/options/:optionId`), `GET /admin/plans/subscriptions`, `GET /admin/plans/revenue?from&to`, `POST /admin/plans/sellers/:sellerId/assign { planOptionId, charge, periodStart, periodEnd, note }`.

**Retirados:** `POST /stores/subscription/upgrade`, `POST /admin/subscriptions` y `PATCH /admin/subscriptions/:id`. `GET /stores/subscription/plans` queda como alias de `GET /plans`.

## 6. Delivery: prioritario y estándar

| | Prioritario | Estándar |
|---|---|---|
| Paquete | Uno (todos los productos de **una** tienda) | Varios, de varias tiendas |
| Recorrido | Tienda → comprador | Tienda → **depósito** → comprador (o → transporte → depósito destino → comprador) |
| Repartidor | `riderType = PRIORITY`, toma del pool (`GET /delivery/available`) | `riderType = STANDARD`, acepta rutas (`GET /delivery/runs/available`) |
| Interciudad | No | Sí |
| Salida | Apenas la tienda lo deja listo | En la ruta del día (corte 15:00) |

Estados del envío estándar:

- **Local:** `AWAITING_STORE` → `READY_FOR_PICKUP` → **`AT_WAREHOUSE`** → `IN_TRANSIT` → `DELIVERED`.
- **Interciudad:** … `AT_WAREHOUSE` → `WITH_CARRIER` → `AT_DEST_CITY` (depósito destino) → `IN_TRANSIT` → `DELIVERED`.

Cada orden (paquete) tiene su propio `deliveryStatus` (`READY_FOR_PICKUP` → `PICKED_UP` → `AT_WAREHOUSE` → …), su `shelfCode` y su `warehouseId`. Los envíos estándar creados antes de esta versión (sin `originWarehouseId`) siguen el circuito viejo hasta terminar.

La cotización devuelve `shipments[].estimatedDispatchDate`: hoy si es día hábil antes del corte, si no el próximo día hábil.

## 7. Rutas

- Un depósito tiene `routeWindowStart` (08:00), `routeCutoff` (15:00), `workDays` (lun–sáb), `maxStopsPerRun` y `maxPackagesPerRun`.
- **Generación:** `POST /warehouse/runs/generate { types? }` (operador o admin), solo dentro de la ventana. A la hora de corte un cron genera la última ronda del día. Lo que queda listo después sale al día hábil siguiente.
- **Recojo** (`PICKUP`): una parada por tienda con pedidos listos, salida y vuelta al depósito.
- **Entrega** (`DELIVERY`): una parada por envío consolidado.
- **Prioritario** (`PRIORITY`): se crea solo al tomar el envío (tienda → comprador) para rastreo y avisos.
- Agrupación: barrido por sectores alrededor del depósito respetando paradas y paquetes; orden óptimo con Mapbox Optimization v1 (hasta 11 paradas por ruta) o con el proveedor local. Con `MAPBOX_OPTIMIZATION_V2=true`, Mapbox reparte toda la flota con capacidad.
- Las tiendas sin coordenadas de recojo y las direcciones sin `lat/lng` no se rutean: el resultado lo informa en `skipped`.

**Repartidor estándar:** `GET /delivery/runs/available` → `POST /delivery/runs/:id/accept` → (entrega: escanear las etiquetas en el depósito) → `POST /delivery/runs/:id/start` → en cada parada escanear (`POST /handoffs/scan`) → `POST /delivery/runs/:id/stops/:stopId/arrived` si el GPS falla → `.../fail` (recojo fallido). Entrega fallida: `POST /delivery/shipments/:id/fail`.

**Operador:** `GET /warehouse/me`, `GET /warehouse/inventory` (por estante con `nextStep`), `GET /warehouse/discrepancies`, `POST /warehouse/receive`, `POST /warehouse/shipments/:id/dispatch`, `GET /warehouse/runs`.

**Admin:** `/admin/warehouses`, `/admin/delivery/runs` (listado, detalle, `PATCH /:id/rider`, `POST /:id/cancel`), `GET /admin/delivery/map`.

## 8. QR de custodia

- **Etiqueta del paquete:** `GET /orders/:orderId/label` (tienda: dueño o encargado). Devuelve `code`, `qrImageBase64` (PNG) y `print` (texto sin datos del comprador). `?reprint=true` invalida la etiqueta anterior.
- **QR de entrega del comprador:** `GET /orders/:orderId/delivery-qr` cuando el envío está `IN_TRANSIT`. Un solo uso, vence en 10 min (se puede pedir otro). El PIN (`GET /orders/:id/delivery-code`) sigue de respaldo.
- **Escaneo:** `POST /handoffs/scan { code, lat?, lng? }`. Devuelve `action`:

| Quién escanea | Qué | `action` |
|---|---|---|
| Repartidor prioritario asignado | Etiqueta en la tienda | `STORE_PICKUP` |
| Repartidor estándar con la tienda en su ruta | Etiqueta en la tienda | `STORE_PICKUP` |
| Operador del depósito | Etiqueta | `WAREHOUSE_RECEIVED` |
| Repartidor con el envío en su ruta de entrega | Etiqueta en el depósito | `LOADED_FOR_DELIVERY` |
| Repartidor que entrega | QR del comprador | `DELIVERED` (escrow a +24 h) |

Los QR van cifrados y autenticados (AES-256-GCM, con `kid` para rotar la clave). Además del cifrado se valida quién escanea y el estado. La entrega por QR y por PIN usan el mismo cierre, así que no hay doble entrega. Historial: `GET /shipments/:id/custody`.

## 9. Rastreo y avisos de llegada

**Repartidor → servidor:**

- Socket `riderLocation { lat, lng, accuracy?, heading?, speed?, ts? }` cada 5–10 s.
- `POST /delivery/location { points: [...] }` para enviar en lote lo acumulado sin señal.

Solo se acepta con una ruta activa. La última posición vive 2 min (sin señal = desconectado) y se guarda un punto cada ~30 s / 50 m.

**Servidor → clientes (Socket.IO, mismo servidor del chat):**

| Evento | A quién | Cuándo |
|---|---|---|
| `riderLocationUpdated` | Tienda | Mientras su recojo es la siguiente parada (`type: 'PICKUP'`) |
| `riderLocationUpdated` | Comprador y la sala `trackShipment` | Cuando su entrega es la siguiente parada (`type: 'DROPOFF'`) |
| `deliveryProgress` | Comprador | Al avanzar la ruta: `{ shipmentId, stopsAway, etaAt }` |
| `riderNear` / `riderArrived` | Tienda / comprador | ETA ≤ 5 min o ≤ 500 m / ≤ 100 m o botón "Llegué" |

- `trackShipment { shipmentId }` → se une a la sala del envío y recibe `trackingSnapshot`. Respaldo HTTP: `GET /shipments/:id/tracking` (estado, línea de tiempo, repartidor, `run.stopsAway`, `live`).
- Los avisos también llegan como notificación in-app (`type: 'DELIVERY'`) y push. Cada aviso sale una sola vez (marca atómica por parada).
- Otros avisos: "Repartidor en camino" (tiendas, al iniciar el recojo), "Tu pedido está en el depósito", "Tu pedido llegó a tu ciudad", "Tu pedido salió a reparto".
- Mapas del front: `GET /config/maps` → `mapboxPublicToken`, `styleUrl`, `provider`.

## 10. Identidad y registro de repartidores

1. `POST /identity/verifications { purpose: 'SELLER' | 'RIDER', ciNumber, consent: true }` → `livenessChallenge` (gesto + código que deben verse en la selfie).
2. `PUT /identity/verifications/:id/documents/CI_FRONT|CI_BACK|SELFIE` (multipart `file`, hasta 8 MB).
3. `POST /identity/verifications/:id/submit`. Con `IDENTITY_PROVIDER=MANUAL` queda en revisión del admin (con el OCR del número de CI). Con `HTTP`, el proveedor decide por umbrales y la zona gris va a revisión.
4. Admin: `GET /admin/identity/verifications`, `GET /admin/identity/verifications/:id` (fotos, CI declarado, OCR, el mismo CI en otras cuentas), `POST /admin/identity/verifications/:id/decision`.

- Un CI aprobado no puede aprobarse en otra cuenta (índice único parcial).
- Aprobar a un vendedor pone `kycStatus=APPROVED`.
- Las fotos se borran `IDENTITY_MEDIA_RETENTION_DAYS` días después de la decisión.
- `POST /auth/kyc/upload` sigue funcionando (flujo viejo), pero la app debería usar `/identity`.

**Repartidor:** `PUT /delivery/application { riderType, department, city, vehicleType, licensePlate, emergencyContact* }` → verificación de identidad (purpose `RIDER`; si ya verificó como vendedor no tiene que repetirla) → `POST /delivery/application/submit`. Admin: `GET /admin/delivery/applications`, `POST /:id/approve` (crea el DeliveryProfile y el rol DELIVERY), `PATCH /:id/reject { reason, needsChanges }`.

> El storage es un microservicio externo: las fotos se suben al contexto `identity`. Confirmar que ese contexto **no se sirve por URL pública** (o mover el storage a un bucket privado con URLs firmadas).

## 11. Cambios de forma para el front

- `sellerProfile.subscription` (en `/users/me`) → `sellerProfile.plan` + `sellerProfile.planTerms`.
- Carrito: `product.seller.subscription` → `product.seller.plan` (`code`, `name`, `salesLimitPerPeriod`).
- `GET /stores/subscription/plans`: ahora cada plan trae `options[]` (ya no hay `tierName`, `monthlyCost` ni `annualCost`).
- Cotización: `serviceFeeAmount`, `serviceFeePerProduct`, `items[].serviceFee`, `shipments[].estimatedDispatchDate`, `shipments[].warehouseId`. `deliveryOptions[0]` (STANDARD) puede venir `available: false`.
- PRIORITY con productos de varias tiendas → no disponible (motivo: «El delivery prioritario lleva un solo paquete…»).
- Nuevo estado `AT_WAREHOUSE` en envíos y órdenes.
- `/users/me` → `deliveryProfile.riderType`.
- Notificaciones con `type: 'DELIVERY'`; el push ya se envía si FCM está configurado.

## 12. Pendientes y decisiones abiertas

- **Proveedor de identidad:** por ahora la verificación facial la decide el admin (MANUAL). Para automatizarla hay que elegir un proveedor KYC que soporte el CI boliviano y conectarlo con `IDENTITY_PROVIDER=HTTP` (el adaptador espera el contrato descrito en `identity-provider.ts`).
- **Mapbox:** pedir el acceso a Optimization v2 (beta). Mientras tanto se usa v1 por grupos de hasta 11 paradas.
- **Storage privado** para las fotos de identidad (ver nota en §10).
