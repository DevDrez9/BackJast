# 09 · Funciones del front: qué agregar, qué modificar y qué quitar

Lista de trabajo para el equipo de front. Sale de comparar, endpoint por endpoint, el OpenAPI de v3 con el de v4:

| | Cantidad |
|---|---|
| Endpoints nuevos → funciones por **agregar** | 71 |
| Endpoints con cambios de request o respuesta → funciones por **modificar** | 53 |
| Endpoints retirados → funciones por **quitar** | 3 |

Si el front todavía está en v2, primero hay que hacer el [anexo v2 → v3](#anexo-si-el-front-todavía-está-en-v2) y después esta página. El porqué de cada cambio está en [08-cambios-desde-v3.md](08-cambios-desde-v3.md). Lo que manda y recibe cada endpoint está en [`api/`](api/README.md).

**Nombres.** Los nombres de función son sugeridos para una capa `api/` del front. Los tipos son los nombres de esquema del OpenAPI, así que salen tal cual con:

```bash
npx openapi-typescript versionesProduccion/v4/openapi.json -o src/api/schema.d.ts
```

```ts
import type { components } from './schema';
type S = components['schemas'];
```

Contenido:

1. [Funciones por quitar](#1-funciones-por-quitar)
2. [Funciones por modificar](#2-funciones-por-modificar)
3. [Funciones por agregar](#3-funciones-por-agregar)
4. [Tiempo real: handlers por agregar](#4-tiempo-real-handlers-por-agregar)
5. [Componentes y utilidades nuevas](#5-componentes-y-utilidades-nuevas)
6. [Checklist por pantalla](#6-checklist-por-pantalla)

---

## 1. Funciones por quitar

| Función de v3 | Endpoint retirado | Reemplazo |
|---|---|---|
| `upgradeSubscription({ tierName })` | `POST /stores/subscription/upgrade` | `subscribe({ planOptionId })` → `POST /stores/me/subscription` |
| `adminCreateSubscriptionPlan(…)` | `POST /admin/subscriptions` | `adminCreatePlan(…)` → `POST /admin/plans` |
| `adminUpdateSubscriptionPlan(id, …)` | `PATCH /admin/subscriptions/:id` | `adminUpdatePlan(id, …)` → `PATCH /admin/plans/:id`; precio y comisión: `adminUpsertPlanOption(id, …)` |

Llamar a estos endpoints ahora devuelve **404**.

---

## 2. Funciones por modificar

### 2.0 Campos que desaparecieron (buscar y reemplazar en todo el front)

Antes que nada, buscar en el código estos campos: ya no llegan.

| Campo que ya no llega | Dónde aparecía | Usar en su lugar |
|---|---|---|
| `address` | direcciones del comprador | `zone` (chip con color) + `reference` + pin (`lat`, `lng`) |
| `dropoffAddress` | todo `Shipment`: compras, ventas, detalle de orden, checkout, repartidor, admin | `dropoffZone` + `dropoffReference` + pin (`dropoffLat`, `dropoffLng`) |
| `pickupAddress` | tienda: `/users/me`, `PATCH /stores/profile`, KYC del admin, upgrade-to-seller | `pickupZone` + `pickupReference` + pin (`pickupLat`, `pickupLng`) |
| `subscription`, `subscriptionId` | `sellerProfile` en `/users/me` y en la tienda | `sellerProfile.plan` (con `benefits`), `sellerProfile.planTerms`, `planId` |
| `tierName`, `monthlyCost`, `annualCost`, `commissionPercentage` del plan | `GET /stores/subscription/plans` | `options[]` (`billingPeriod`, `price`, `commissionPercentage`) y `benefits[]` |
| `product.seller.subscription` | ítems del carrito | `product.seller.plan` (`code`, `name`, `salesLimitPerPeriod`) |
| `hasPickupAddress` | `sellerProfile` | `hasPickupLocation` (el viejo sigue llegando, pero está obsoleto) |

### 2.1 Direcciones del comprador

| Función | Endpoint | Cambio en el request | Cambio en la respuesta |
|---|---|---|---|
| `createAddress(body)` | `POST /users/me/addresses` | **+** `zoneId` (obligatorio), `receptionFrom?`, `receptionTo?` · `lat`/`lng` pasan a **obligatorios** · **−** `address` · `department`/`city` ya no se mandan | **+** `zone`, `zoneId`, `needsUpdate`, `receptionFrom`, `receptionTo` · **−** `address` |
| `updateAddress(id, body)` | `PATCH /users/me/addresses/:id` | igual que crear (todo opcional) | igual que crear |
| `listAddresses()` | `GET /users/me/addresses` | — | igual que crear |

```ts
// antes (v3)
createAddress({ department, city, address, phone, reference, lat, lng, label, isDefault })
// ahora (v4)
createAddress(body: {
  zoneId: string; lat: number; lng: number; phone: string;
  reference?: string; label?: string; isDefault?: boolean;
  receptionFrom?: string | null; receptionTo?: string | null; // "HH:mm", ambos o ninguno
}): Promise<S['BuyerAddressEntity']>
```

Si `needsUpdate` es `true`, mostrar un aviso y abrir la edición: con esa dirección el checkout falla.

### 2.2 Perfil y tienda

| Función | Endpoint | Cambio |
|---|---|---|
| `getMe()` / `updateMe(body)` | `GET /users/me`, `PATCH /users/me` | Respuesta: `sellerProfile.subscription` → `plan` + `planTerms`; `pickupAddress` → `pickupZoneId` + `pickupZone`; **+** `hasPickupLocation`; **+** `deliveryProfile.riderType`; `roles` puede traer `WAREHOUSE_OPERATOR` |
| `updateStoreProfile(body)` | `PATCH /stores/profile` | Request: **−** `pickupAddress`, **+** `pickupZoneId` (con `pickupLat`, `pickupLng`, `pickupReference`, `pickupPhone`, `pickupHours`). Respuesta: **+** `pickupZone` |
| `upgradeToSeller()` | `POST /users/upgrade-to-seller` | Respuesta: `pickupAddress` → `pickupZoneId`/`pickupZone`; `subscriptionId` → `planId` |
| Guardas de navegación por rol | — | Agregar `WAREHOUSE_OPERATOR` y separar el repartidor por `riderType` (`PRIORITY` / `STANDARD`) |

### 2.3 Cotización y checkout

| Función | Endpoint | Request | Respuesta |
|---|---|---|---|
| `quoteCart(body)` | `POST /cart/quote` | **+** `deliveryType?`, `receptionFrom?`, `receptionTo?` | **+** `serviceFeeAmount`, `serviceFeePerProduct`, `deliveryType`, `deliveryError`, `deliveryOptions[]`, `dropoffZone`, `reception`, `items[].serviceFee`, `shipments[].deliveryType`, `estimatedDispatchDate`, `estimatedDeliveryDate`, `deliveryWindow`, `estimatedTravelMinutes`, `warehouseId` |
| `quoteOrder(body)` | `POST /orders/quote` | igual | igual |
| `checkoutCart(body)` | `POST /cart/checkout` | **+** `deliveryType?`, `receptionFrom?`, `receptionTo?` | **+** `paymentIntent.serviceFeeAmount`, `orders[].serviceFeeAmount`, `shipments[].deliveryType`, `dropoffZone`, `receptionFrom/To`, `estimatedDispatchDate` · **−** `shipments[].dropoffAddress` |
| `createOrder(body)` | `POST /orders` | igual | igual |

```ts
type DeliveryType = 'STANDARD' | 'PRIORITY';
type CheckoutOptions = { deliveryType?: DeliveryType; receptionFrom?: string; receptionTo?: string };

quoteCart(body: { addressId: string } & CheckoutOptions): Promise<S['CheckoutQuoteResponseDto']>
quoteOrder(body: { productId: string; quantity: number; addressId: string; size?: string } & CheckoutOptions): Promise<S['CheckoutQuoteResponseDto']>
checkoutCart(body: { addressId: string } & CheckoutOptions): Promise<S['CheckoutResponseDto']>
createOrder(body: { productId: string; quantity: number; addressId: string; size?: string } & CheckoutOptions): Promise<S['CheckoutResponseDto']>
```

Lógica de la pantalla de checkout:

- Guardar el `deliveryType` elegido y mandarlo **igual** en la cotización y en el checkout.
- Mostrar `serviceFeeAmount` como línea aparte.
- Usar `totalAmount` (ya incluye todo) como total.
- Habilitar «Pagar» solo con `canCheckout`.

### 2.4 Órdenes, compras, ventas y QR

| Función | Endpoint | Cambio |
|---|---|---|
| `getMyPurchases(q)` | `GET /orders/my-purchases` | **+** `serviceFeeAmount` y campos de custodia en cada orden (`warehouseId`, `shelfCode`, `receivedAtWarehouseAt`, `labelVersion`, `pickupStopId`); en `shipment`: **+** `deliveryType`, `dropoffZone`, `receptionFrom/To`, `estimatedDispatchDate`, **−** `dropoffAddress` |
| `getMySales(q)` | `GET /orders/my-sales` | Query **+** `deliveryType`. Respuesta **+** `unitCost`, `costAmount`, `profit` (solo dueño), `shipment.deliveryType`, campos de custodia |
| `getOrder(id)` | `GET /orders/:id` | Igual que compras + `paymentIntent.serviceFeeAmount` |
| `getPaymentIntent(id)` | `GET /payment-intents/:id` | **+** `paymentIntent.serviceFeeAmount`, `subscriptionId`; envíos sin `dropoffAddress` |
| `markOrderReady(id)` | `PATCH /orders/:id/ready` | El `message` pide pegar la etiqueta → abrir la impresión de la etiqueta ([§3.4](#34-custodia-qr-y-rastreo)) |
| `cancelOrder(id)`, `confirmReceipt(id)` | `POST /orders/:id/cancel`, `/confirm-receipt` | Solo campos nuevos en la orden; sin cambios de lógica |

`DeliveryStatus` suma `AT_WAREHOUSE`: agregarlo al mapa de textos y colores del estado.

### 2.5 Carrito y productos

| Función | Endpoint | Cambio |
|---|---|---|
| `getCart()` | `GET /cart` | `items[].product.seller.subscription` → `items[].product.seller.plan` |
| `createProduct(body)` / `updateProduct(id, body)` | `POST /products`, `PATCH /products/:id` | Request **+** `costPrice?` (`null` lo borra). Respuesta **+** `costPrice`, `commissionPercentage`, `unitNet`, `unitProfit`, `marginPercent` |
| `getMyProducts(q)` | `GET /products/mine` | Respuesta **+** los mismos 5 campos |
| `getMeasurementFields(subcategoryId)` | `GET /categories/subcategories/:id/measurement-fields` | Sin cambio de forma, pero `requiresMeasurements` ahora mira el producto: usarlo para marcar las medidas como obligatorias |

### 2.6 Planes y destacados

| Función | Endpoint | Cambio |
|---|---|---|
| `getPlans()` | `GET /stores/subscription/plans` | Ahora es alias de `GET /plans`: **−** `tierName`, `monthlyCost`, `annualCost`, `commissionPercentage`; **+** `code`, `name`, `options[]`, `benefits[]`, límites. Conviene renombrarla y apuntarla a `/plans` |
| `getMyPlacements()` | `GET /featured/placements/mine` | **+** `creditId`, `isReward` (mostrar «Premio» y no el monto) |
| `buyPlacement(body)` | `POST /featured/placements` | **+** `placement.creditId`, `placement.isReward`, `paymentIntent.serviceFeeAmount` |

### 2.7 Repartidor (endpoints que ya existían)

Todas estas funciones devuelven un envío: **−** `dropoffAddress`, **+** `deliveryType`, `dropoffZone`, `dropoffZoneId`, `receptionFrom/To`, `originWarehouseId`, `destWarehouseId`, `estimatedDispatchDate`.

| Función | Endpoint |
|---|---|
| `getPool()` | `GET /delivery/available` |
| `getMyShipments(q)` / `getMyShipment(id)` | `GET /delivery/shipments`, `GET /delivery/shipments/:id` |
| `claimShipment(id)` | `POST /delivery/shipments/:id/claim` |
| `pickupOrder(orderId)` | `POST /delivery/orders/:orderId/pickup` |
| `startShipment(id)` / `dispatchShipment(id, body)` | `POST /delivery/shipments/:id/start`, `/dispatch` |
| `deliverShipment(id, body)` / `failShipment(id, body)` | `POST /delivery/shipments/:id/deliver`, `/fail` |

Para el repartidor `PRIORITY` el recojo y la entrega pasan a hacerse **escaneando** (`scanHandoff`, [§3.4](#34-custodia-qr-y-rastreo)). `pickupOrder` y `deliverShipment` (PIN) quedan como respaldo manual.

### 2.8 Admin (endpoints que ya existían)

| Función | Endpoint | Cambio |
|---|---|---|
| `adminListRates()` / `adminUpsertRate(body)` | `GET/POST /admin/delivery/rates` | **+** `priorityFee` (`null` = sin prioritario en esa ciudad; no menor que `fee`) |
| `adminListRiders()` / `adminCreateRider(body)` / `adminUpdateRider(id, body)` | `GET/POST /admin/delivery/riders`, `PATCH /admin/delivery/riders/:id` | **+** `riderType` en request y respuesta |
| `adminListShipments(q)` | `GET /admin/delivery/shipments` | Query **+** `deliveryType`; envíos sin `dropoffAddress` |
| `adminAssignShipment`, `adminMarkArrived`, `adminFailShipment`, `adminRetryShipment`, `adminReturnShipment` | `/admin/delivery/shipments/:id/*` | Envío sin `dropoffAddress` (mismo cambio que §2.7) |
| `adminDeliveryReport(q)` | `GET /admin/delivery/report` | **+** `byDeliveryType { STANDARD, PRIORITY }`; en cada ítem: `priorityDeliveries`, `priorityFees`, `rider.riderType` |
| `adminListPlacements(q)` / `adminCancelPlacement(id)` | `GET /admin/featured/placements`, `PATCH .../:id/cancel` | **+** `creditId`, `isReward` (cancelar un premio no reembolsa) |
| `adminKycPending()` / `adminSetKyc(sellerId, body)` | `GET /admin/kyc-pending`, `PATCH /admin/kyc/:sellerId` | `pickupAddress` → `pickupZone`; `subscriptionId` → `planId`. Para vendedores nuevos, usar la revisión de identidad ([§3.6](#36-identidad-y-registro-de-repartidores)) |
| `adminGetPaymentIntent(id)` / `adminVerifyPayment(id, body)` | `GET /admin/payment-intents/:id`, `POST .../verify` | **+** `serviceFeeAmount`, `subscriptionId` (un QR puede ser de suscripción) |

---

## 3. Funciones por agregar

### 3.1 Zonas y mapas (público)

| Función | Endpoint | Devuelve |
|---|---|---|
| `listZones(q?: { department?, city? })` | `GET /delivery-zones` | `S['DeliveryZoneDto'][]` |
| `getMapsConfig()` | `GET /config/maps` | `S['MapsConfigDto']`: `{ provider, mapboxPublicToken \| null, styleUrl, optimizationV2 }` |

Cachear las dos al iniciar la app. Hoy `mapboxPublicToken` es `null`: el componente de mapa necesita otro proveedor de teselas como respaldo.

### 3.2 Comprador

| Función | Endpoint | Devuelve |
|---|---|---|
| `getShipmentTracking(shipmentId)` | `GET /shipments/:id/tracking` | `S['ShipmentTrackingDto']`: estado, `timeline`, `rider`, `run { stopsAway, etaAt }`, `live` |
| `getShipmentCustody(shipmentId)` | `GET /shipments/:id/custody` | `S['CustodyEventDto'][]` |
| `getDeliveryQr(orderId)` | `GET /orders/:orderId/delivery-qr` | `S['DeliveryQrDto']`: `{ code, qrImageBase64, expiresAt }` (un uso, 10 min) |

### 3.3 Tienda (dueño)

| Función | Endpoint | Devuelve |
|---|---|---|
| `getPlans()` | `GET /plans` | `S['PlanWithBenefitsDto'][]` |
| `getMySubscription()` | `GET /stores/me/subscription` | `S['MySubscriptionDto']`: `terms`, `benefits`, `current`, `pending` |
| `subscribe(planOptionId)` | `POST /stores/me/subscription` | `S['SubscribeResponseDto']`: `payment` (QR) o `scheduled: true` |
| `renewSubscription()` | `POST /stores/me/subscription/renew` | `S['RenewSubscriptionResponseDto']` (QR) |
| `updateMySubscription({ autoRenew?, cancelAtPeriodEnd? })` | `PATCH /stores/me/subscription` | `S['SellerSubscriptionDto']` |
| `cancelPendingSubscription()` | `DELETE /stores/me/subscription/pending` | `{ message }` |
| `getEarnings(q?: { from?, to?, groupBy?: 'day' \| 'month' })` | `GET /stores/me/earnings` | `S['EarningsResponseDto']`. **403** si el plan no tiene `EARNINGS_REPORT` |
| `getFeaturedCredits()` | `GET /featured/credits` | `S['FeaturedCreditsMineDto']`: `progress`, `available`, `credits[]` |
| `redeemFeaturedCredit(creditId, { productId, startsAt? })` | `POST /featured/credits/:id/redeem` | `S['RedeemCreditResponseDto']` |

### 3.4 Custodia QR y rastreo

| Función | Endpoint | Quién | Devuelve |
|---|---|---|---|
| `getPackageLabel(orderId, { reprint?: boolean })` | `GET /orders/:orderId/label` | tienda (dueño o encargado) | `S['PackageLabelDto']`: `labelSvg`, `qrImageBase64`, `code`, `zone`, `print` |
| `scanHandoff({ code, lat?, lng?, warehouseId? })` | `POST /handoffs/scan` | repartidor, operador, admin | `S['HandoffScanResponseDto']`: ramificar por `action` |

```ts
const res = await scanHandoff({ code, lat, lng });
switch (res.action) {
  case 'STORE_PICKUP':        /* estándar: res.stopDone · prioritario: res.shipmentPickedUp */ break;
  case 'WAREHOUSE_RECEIVED':  /* mostrar res.shelfCode con el color de res.zone */ break;
  case 'LOADED_FOR_DELIVERY': /* res.shipmentLoaded: envío completo cargado */ break;
  case 'DELIVERED':           /* res.confirmationDeadline */ break;
}
```

Errores del escaneo que conviene traducir a mensajes claros:

- `Esta etiqueta fue reemplazada: usa la etiqueta reimpresa`
- `El QR de entrega venció: pide al comprador que lo actualice`
- `Este QR de entrega ya se usó`
- `Acepta la ruta antes de recoger sus paquetes`
- `Este paquete no está asignado a ti en este momento`

### 3.5 Repartidor estándar (rutas) y ubicación

| Función | Endpoint | Devuelve |
|---|---|---|
| `getAvailableRuns()` | `GET /delivery/runs/available` | `S['DeliveryRunDto'][]` (sin datos del comprador) |
| `getMyRuns({ all?: boolean })` | `GET /delivery/runs` | `S['DeliveryRunDto'][]` |
| `getRun(runId)` | `GET /delivery/runs/:id` | `S['DeliveryRunDto']`: `stops[]` en orden, `geometry`, `estimatedMinutes` |
| `acceptRun(runId)` | `POST /delivery/runs/:id/accept` | `S['RunActionResponseDto']` |
| `startRun(runId)` | `POST /delivery/runs/:id/start` | `S['RunActionResponseDto']` (+ `skipped`) |
| `markStopArrived(runId, stopId)` | `POST /delivery/runs/:id/stops/:stopId/arrived` | `S['RunActionResponseDto']` |
| `failStop(runId, stopId, { reason })` | `POST /delivery/runs/:id/stops/:stopId/fail` | `S['RunActionResponseDto']` |
| `sendLocationBatch(points)` | `POST /delivery/location` | `S['LocationIngestResponseDto']`: `{ accepted, reason? }` |

`sendLocationBatch` es el respaldo del socket (`riderLocation`, [§4](#4-tiempo-real-handlers-por-agregar)): hasta 100 puntos `{ lat, lng, accuracy?, heading?, speed?, ts? }`.

### 3.6 Identidad y registro de repartidores

| Función | Endpoint | Devuelve |
|---|---|---|
| `getMyVerifications()` | `GET /identity/verifications/me` | `S['IdentityVerificationDto'][]` (la última por propósito) |
| `startVerification({ purpose: 'SELLER' \| 'RIDER', ciNumber, consent: true })` | `POST /identity/verifications` | `S['IdentityActionResponseDto']` (con `livenessChallenge`) |
| `uploadIdentityDocument(id, kind: 'CI_FRONT' \| 'CI_BACK' \| 'SELFIE', file)` | `PUT /identity/verifications/:id/documents/:kind` | `S['IdentityVerificationDto']` (`hasCiFront`, `hasCiBack`, `hasSelfie`) |
| `submitVerification(id)` | `POST /identity/verifications/:id/submit` | `S['IdentityActionResponseDto']` |
| `getMyRiderApplication()` | `GET /delivery/application` | `S['MyRiderApplicationDto']`: `application`, `identity[]` |
| `saveRiderApplication(body)` | `PUT /delivery/application` | `S['RiderApplicationEntity']` |
| `submitRiderApplication()` | `POST /delivery/application/submit` | `S['RiderApplicationEntity']` |

```ts
uploadIdentityDocument(id: string, kind: 'CI_FRONT' | 'CI_BACK' | 'SELFIE', file: File) {
  const fd = new FormData();
  fd.append('file', file);                 // JPG, PNG, WEBP o HEIC, máx. 8 MB
  return api.put(`/identity/verifications/${id}/documents/${kind}`, fd);
}

saveRiderApplication(body: {
  department: string; city: string; vehicleType: string;
  riderType?: 'PRIORITY' | 'STANDARD'; licensePlate?: string;
  emergencyContactName?: string; emergencyContactPhone?: string;
})
```

### 3.7 Operador del depósito (rol nuevo `WAREHOUSE_OPERATOR`)

| Función | Endpoint | Devuelve |
|---|---|---|
| `getMyWarehouse()` | `GET /warehouse/me` | `S['WarehouseEntity']` |
| `getInventory()` | `GET /warehouse/inventory` | `S['WarehouseInventoryDto']`: `zones[]`, `shipments[]` con `shelfCode` y `nextStep` |
| `getDiscrepancies()` | `GET /warehouse/discrepancies` | `S['WarehouseDiscrepanciesDto']`: `notReceived`, `carrierLate` |
| `receivePackage(orderId)` | `POST /warehouse/receive` | `S['WarehouseReceiveResponseDto']` (manual; lo normal es `scanHandoff`) |
| `dispatchToCarrier(shipmentId, { carrierName, carrierTrackingCode?, carrierReceiptUrl? })` | `POST /warehouse/shipments/:id/dispatch` | `S['WarehouseDispatchResponseDto']` |
| `generateRuns({ types?: ('PICKUP' \| 'DELIVERY')[] })` | `POST /warehouse/runs/generate` | `S['RunGenerationResultDto']`: `zones[]`, `skipped` |
| `getWarehouseRuns(q?: { status?, type?, date?, page?, limit? })` | `GET /warehouse/runs` | `S['RunPageDto']` |

Todas aceptan `?warehouseId=` cuando quien llama es admin.

### 3.8 Admin

**Zonas**

| Función | Endpoint |
|---|---|
| `adminListZones({ department?, city?, includeInactive? })` | `GET /admin/delivery-zones` |
| `adminCreateZone({ department, city, name, code, color, sortOrder? })` | `POST /admin/delivery-zones` |
| `adminGetZone(id)` / `adminUpdateZone(id, body)` | `GET/PATCH /admin/delivery-zones/:id` |
| `adminDeactivateZone(id)` | `DELETE /admin/delivery-zones/:id` |

**Depósitos, rutas y mapa**

| Función | Endpoint |
|---|---|
| `adminListWarehouses()` / `adminGetWarehouse(id)` | `GET /admin/warehouses`, `GET /admin/warehouses/:id` |
| `adminCreateWarehouse(body)` / `adminUpdateWarehouse(id, body)` | `POST /admin/warehouses`, `PATCH /admin/warehouses/:id` |
| `adminAddWarehouseStaff(id, { userId? } \| { email, phone, password, displayName? })` | `POST /admin/warehouses/:id/staff` |
| `adminRemoveWarehouseStaff(id, staffId)` | `DELETE /admin/warehouses/:id/staff/:staffId` |
| `adminListRuns(q)` / `adminGetRun(id)` | `GET /admin/delivery/runs`, `GET /admin/delivery/runs/:id` |
| `adminReassignRun(id, riderId \| null)` / `adminCancelRun(id)` | `PATCH /admin/delivery/runs/:id/rider`, `POST /admin/delivery/runs/:id/cancel` |
| `adminDeliveryMap({ warehouseId?, zone? })` | `GET /admin/delivery/map` (refrescar cada 10–15 s) |
| `adminForceGenerateRuns(warehouseId, types?)` | `POST /warehouse/runs/generate?warehouseId=&force=true` |

**Identidad y repartidores**

| Función | Endpoint |
|---|---|
| `adminListVerifications({ status?, purpose?, page?, limit? })` | `GET /admin/identity/verifications` |
| `adminGetVerification(id)` | `GET /admin/identity/verifications/:id` |
| `adminDecideVerification(id, { decision: 'APPROVED' \| 'REJECTED', reason? })` | `POST /admin/identity/verifications/:id/decision` |
| `adminListRiderApplications({ status?, page?, limit? })` | `GET /admin/delivery/applications` |
| `adminApproveRiderApplication(id)` | `POST /admin/delivery/applications/:id/approve` |
| `adminRejectRiderApplication(id, { reason, needsChanges? })` | `PATCH /admin/delivery/applications/:id/reject` |

**Planes y premios**

| Función | Endpoint |
|---|---|
| `adminListPlans()` / `adminGetPlan(id)` | `GET /admin/plans`, `GET /admin/plans/:id` |
| `adminCreatePlan(body)` / `adminUpdatePlan(id, body)` / `adminDeletePlan(id)` | `POST /admin/plans`, `PATCH/DELETE /admin/plans/:id` |
| `adminUpsertPlanOption(id, { billingPeriod, price, commissionPercentage })` | `POST /admin/plans/:id/options` |
| `adminDeactivatePlanOption(id, optionId)` | `DELETE /admin/plans/:id/options/:optionId` |
| `adminListSubscriptions({ status?, expiringBefore?, sellerId?, page?, limit? })` | `GET /admin/plans/subscriptions` (respuesta `{ items, total, page, limit }`) |
| `adminPlansRevenue({ from, to })` | `GET /admin/plans/revenue` |
| `adminAssignPlan(sellerId, { planOptionId, charge?, periodStart?, periodEnd?, note? })` | `POST /admin/plans/sellers/:sellerId/assign` |
| `adminListFeaturedCredits({ status? })` | `GET /admin/featured/credits` |

---

## 4. Tiempo real: handlers por agregar

Mismo socket que el chat. Detalle en [04-tiempo-real.md](04-tiempo-real.md).

| Función / handler | Tipo | Dónde |
|---|---|---|
| `trackShipment(shipmentId)` / `untrackShipment(shipmentId)` | `emit` con ack | Al entrar y salir del seguimiento (comprador, tienda, admin) |
| `on('trackingSnapshot')` | listener | Pinta el estado inicial (misma forma que `getShipmentTracking`) |
| `on('riderLocationUpdated')` | listener | Mueve el marcador (`type: 'PICKUP'` en la tienda, `'DROPOFF'` en el comprador) |
| `on('deliveryProgress')` | listener | «Faltan N paradas» y ETA |
| `on('riderNear')` / `on('riderArrived')` | listener | Banner o toast (tienda y comprador) |
| `emitRiderLocation(point)` | `emit` con ack | App del repartidor, cada 5–10 s con una ruta activa |
| `on('paymentConfirmed')` (modificar) | listener | Ahora también llega con `purpose: 'SUBSCRIPTION'`: refrescar `getMySubscription()` |
| `on('shipmentUpdated')` (modificar) | listener | Llega en los estados nuevos (`AT_WAREHOUSE`, cargado, despachado) |

```ts
// Cola de posiciones del repartidor: socket si hay conexión, lote REST si no
const pending: S['LocationPointDto'][] = [];
function emitRiderLocation(p: S['LocationPointDto']) {
  if (socket.connected) socket.emit('riderLocation', p);
  else pending.push(p);
}
socket.on('connect', async () => {
  while (pending.length) await sendLocationBatch(pending.splice(0, 100));
});
```

---

## 5. Componentes y utilidades nuevas

| Componente / utilidad | Para qué | Datos |
|---|---|---|
| `ZoneChip` | Mostrar una zona con su color (direcciones, envíos, paradas, estantes, inventario) | `zone.name`, `zone.code`, `zone.color` (fondo), `zone.textColor` (texto) |
| `ZonePicker` | Elegir la zona de una dirección o de la tienda | `listZones({ department, city })` |
| `MapPinPicker` | Marcar el pin (`lat`/`lng`) | `getMapsConfig()`; respaldo sin token de Mapbox |
| `ReceptionWindowInput` | Horario de recepción `HH:mm`–`HH:mm` (ambos o ninguno, ≥ 60 min) | dirección o checkout |
| `DeliveryTypeSelector` | Estándar / Prioritario con precio y motivo de no disponible | `quote.deliveryOptions` |
| `CheckoutSummary` (modificar) | Productos + envío + tarifa de servicio + total + entrega estimada | `itemsAmount`, `deliveryAmount`, `serviceFeeAmount`, `totalAmount`, `shipments[].estimatedDeliveryDate`, `deliveryWindow` |
| `LabelPrint` | Imprimir `labelSvg` (300×440) en una ventana de impresión | `getPackageLabel(orderId)` |
| `QrScanner` | Cámara → `scanHandoff({ code, lat, lng })` | repartidor y operador |
| `DeliveryQrCard` | QR del comprador con cuenta regresiva hasta `expiresAt` y botón «Generar otro» | `getDeliveryQr(orderId)` |
| `TrackingMap` | Ruta (`geometry`), marcador en vivo y paradas | `getShipmentTracking` + eventos |
| `CustodyTimeline` | Línea de tiempo de traspasos | `getShipmentCustody` |
| `RunStopList` | Paradas en orden con zona, ETA, referencia y teléfono | `getRun(id).stops` |
| `PlanComparison` | Planes, opciones (NONE / MONTHLY / ANNUAL) y `benefits[].label`, con «Próximamente» si `comingSoon` | `getPlans()` |
| `IdentityWizard` | Consentimiento → CI → `livenessChallenge` → fotos → enviar → estado | `/identity/*` |
| `EarningsLocked` | Pantalla bloqueada si `getEarnings` da 403 | botón a los planes |
| `enumLabels` (modificar) | Textos de los enums nuevos | ver [08 §4](08-cambios-desde-v3.md#4-estados-y-enums-nuevos) |

---

## 6. Checklist por pantalla

### Comprador

- [ ] **Direcciones:** formulario con `ZonePicker` + `MapPinPicker` + referencia + horario; sin campo de texto de dirección.
- [ ] **Direcciones:** aviso y edición obligatoria si `needsUpdate`.
- [ ] **Checkout:** `DeliveryTypeSelector`; recotizar al cambiar tipo, dirección u horario.
- [ ] **Checkout:** línea «Tarifa de servicio»; entrega estimada (estándar).
- [ ] **Checkout:** mensajes de `errors[]` y `deliveryOptions[].reason`.
- [ ] **Mis compras / detalle:** `ZoneChip` en vez de la dirección; estado `AT_WAREHOUSE`; badge «Prioritario».
- [ ] **Seguimiento:** `TrackingMap` + `CustodyTimeline` + «faltan N paradas»; `trackShipment` al entrar y `untrackShipment` al salir.
- [ ] **Recibir:** `DeliveryQrCard` con el envío `IN_TRANSIT`; el PIN queda como opción secundaria.
- [ ] **Notificaciones:** ícono para `type: 'DELIVERY'`.
- [ ] **Quiero ser repartidor:** formulario → `IdentityWizard` (RIDER) → enviar → estado de la solicitud.

### Tienda (dueño y encargado)

- [ ] **Onboarding:** paso «Zona y pin de recojo» (`hasPickupLocation`); `IdentityWizard` (SELLER) en lugar de subir solo el carnet.
- [ ] **Ventas:** botón «Imprimir etiqueta» después de «Listo» (y «Reimprimir»); filtro por tipo de delivery.
- [ ] **Ventas:** columnas de costo y ganancia (solo dueño).
- [ ] **Recojo:** aviso «Repartidor en camino» y banner `riderNear` / `riderArrived`.
- [ ] **Productos:** campo «Valor de compra» (solo dueño), ganancia y margen por unidad; medidas obligatorias según `requiresMeasurements`.
- [ ] **Plan:** `PlanComparison` → elegir opción → QR → `paymentConfirmed` (`SUBSCRIPTION`).
- [ ] **Mi plan:** estado, renovar, renovación automática, cancelar al fin del período, cambio programado.
- [ ] **Premios:** barra de progreso y canje por producto.
- [ ] **Ganancias:** reporte o `EarningsLocked`.

### Repartidor

- [ ] **Inicio:** separar por `riderType` (PRIORITY → pool; STANDARD → rutas).
- [ ] **Prioritario:** escanear la etiqueta para recoger y el QR del comprador para entregar.
- [ ] **Estándar:** rutas disponibles → aceptar → detalle con `RunStopList` y mapa → cargar (escaneo) → iniciar → escanear en cada parada → «Llegué» / recojo fallido.
- [ ] **Ambos:** envío de ubicación (`emitRiderLocation` + cola offline) mientras haya ruta activa; pedir permiso de ubicación.

### Operador del depósito (app o pantallas nuevas)

- [ ] Login y navegación para el rol `WAREHOUSE_OPERATOR`.
- [ ] **Recepción:** `QrScanner` → estante + `ZoneChip` grande.
- [ ] **Inventario** por zona/color con `nextStep`; **Faltantes**.
- [ ] **Despacho interciudad** con transporte y guía.
- [ ] **Rutas del día** + «Generar rutas» (recojo en la mañana, entrega en la tarde).

### Admin

- [ ] **Zonas:** CRUD con selector de color (error 409 si el color está repetido).
- [ ] **Depósitos:** CRUD, horarios, operadores.
- [ ] **Rutas:** lista, detalle, reasignar, cancelar, generar forzado.
- [ ] **Mapa en vivo:** depósitos, repartidores y rutas.
- [ ] **Repartidores:** `riderType`; solicitudes (aprobar, pedir cambios, rechazar).
- [ ] **Identidad:** cola de revisión con fotos, CI, OCR, `livenessChallenge` y CI duplicado → decidir.
- [ ] **Planes:** CRUD con opciones y beneficios; suscripciones; ingresos; asignar plan a una tienda.
- [ ] **Tarifas:** campo `priorityFee`.
- [ ] **Reporte de repartidores:** `byDeliveryType`.
- [ ] **Destacados:** marca de premio; listado de premios.
- [ ] **Quitar:** pantallas de `/admin/subscriptions`.

---

## Anexo: si el front todavía está en v2

Cambios de v2 a v3 (detalle en [07-cambios-desde-v2.md](07-cambios-desde-v2.md)). Si el front ya integró v3, saltar esta sección.

**Agregar (16 funciones)**

| Función | Endpoint |
|---|---|
| `quoteCart`, `quoteOrder` | `POST /cart/quote`, `POST /orders/quote` |
| `getPaymentIntent(id)` | `GET /payment-intents/:id` |
| `updateCartItem(itemId, { quantity })` | `PATCH /cart/items/:itemId` |
| `changePassword({ currentPassword, newPassword })` | `POST /auth/change-password` |
| `getFavorites`, `getFavoriteIds`, `addFavorite`, `removeFavorite`, `syncFavorites` | `/users/me/favorites*` |
| `registerDevice`, `listDevices`, `removeDevice` | `/users/me/devices*` |
| `markChatRead(sessionId)`, `getChatUnreadCount()`, `sendChatMessageRest(sessionId, content)` | `POST /chat/sessions/:id/read`, `GET /chat/unread-count`, `POST /chat/sessions/:id/messages` |

**Modificar**

| Función | Cambio |
|---|---|
| `getMyPurchases`, `getMySales` | Respuesta paginada `{ data, total, page, limit }` (antes era un array) |
| `getMyTickets`, `adminListTickets` | Respuesta paginada `{ data, total, page, limit }` |
| `addCartItem`, `createOrder` | **+** `size` (obligatoria si el producto tiene tallas) |
| `register`, `updateMe`, `createStaff`, `adminCreateRider`, `adminUpdateRider` | **+** `displayName` |
| `updateStoreProfile` | **+** `description` |
| `adminResolveTicket` | **+** `resolutionNote` |
| `getTopRatedStores` | `city` pasa a opcional |
| `adminListRiders` | `pending` pasa a opcional y booleano |
| Acciones del repartidor y del admin de envíos | Devuelven el envío actualizado + `message` (antes solo `{ message }`) |
