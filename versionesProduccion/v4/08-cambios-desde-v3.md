# 08 · Qué cambió para el front desde v3

Cambios del backend entre el 6 y el 14 de octubre de 2026. Todo está en el código, en [`openapi.json`](openapi.json) y en la referencia de [`api/`](api/README.md). Los 226 endpoints declaran su respuesta, así que se pueden regenerar los tipos del cliente (`npx openapi-typescript openapi.json -o src/api/schema.d.ts`).

La lista de funciones del front por agregar, modificar o quitar, con firmas y checklist por pantalla, está en [09-funciones-front.md](09-funciones-front.md).

La página está ordenada por urgencia:

1. [Lo que rompe pantallas que ya existen](#1-lo-que-rompe-pantallas-que-ya-existen): arreglarlo antes de probar contra v4.
2. [Funciones nuevas por rol](#2-funciones-nuevas-por-rol): pantallas por construir.
3. [Tiempo real](#3-tiempo-real), [estados nuevos](#4-estados-y-enums-nuevos), [cuentas de staging](#5-cuentas-de-staging) y [pendientes](#6-pendientes-que-afectan-al-front).

---

## 1. Lo que rompe pantallas que ya existen

### 1.1 Direcciones: zona + pin, sin texto

Se quitó la dirección escrita en todo el sistema. Ahora una dirección es **zona de reparto + pin en el mapa + referencia corta**.

| Antes (v3) | Ahora (v4) |
|---|---|
| `POST /users/me/addresses { department, city, address, phone, reference?, lat?, lng? }` | `POST /users/me/addresses { zoneId, lat, lng, phone, reference?, label?, isDefault?, receptionFrom?, receptionTo? }` |
| `address` obligatorio | `address` **ya no se acepta**: 400 `property address should not exist` |
| `lat`/`lng` opcionales | `lat`/`lng` **obligatorios** (el pin) |
| `department`/`city` los elegía el usuario | Se copian de la zona (si se mandan, se ignoran) |
| — | Respuesta: `zone { id, name, code, color, textColor, city, department }`, `needsUpdate`, `receptionFrom`, `receptionTo` |

**Formulario nuevo:**

1. `GET /delivery-zones?department=&city=` → lista de zonas con su color. Es público.
2. El usuario elige la zona y marca el pin en el mapa (ver [§2.7 Mapas](#27-mapas)).
3. Opcional: referencia corta (máx. 150), horario de recepción (`"15:00"`–`"18:00"`, ambos o ninguno, mínimo 60 min).

**Direcciones viejas:** vienen con `needsUpdate: true` (sin zona o sin pin). Hasta que se completen, el checkout responde `Actualiza esta dirección: elige tu zona y marca tu ubicación en el mapa`. Mostrar un aviso y llevar al usuario a editar.

**Zona desactivada por el admin:** el checkout responde `La zona de tu dirección ya no está disponible: elige otra zona`.

### 1.2 Tienda: zona + pin de recojo

| Antes | Ahora |
|---|---|
| `PATCH /stores/profile { pickupAddress, … }` | `PATCH /stores/profile { pickupZoneId, pickupLat, pickupLng, pickupReference?, pickupPhone?, pickupHours? }` |
| `sellerProfile.pickupAddress` | `sellerProfile.pickupZoneId` + `pickupZone` (con color) |
| `sellerProfile.hasPickupAddress` | `sellerProfile.hasPickupLocation`. `hasPickupAddress` sigue llegando como alias **obsoleto** |

Hasta que la tienda configure zona y pin, **sus productos no se pueden comprar**. El mensaje es `La tienda X aún no configuró su ubicación de recojo (zona y pin en el mapa)`. Agregar este paso al checklist de onboarding.

### 1.3 Envíos y paradas: sin dirección escrita

- `Shipment.dropoffAddress` → `dropoffZoneId` + `dropoffZone`. El pin está en `dropoffLat`/`dropoffLng`, más `dropoffReference` y `dropoffPhone`.
- Nuevos en el envío: `receptionFrom`/`receptionTo`, `originWarehouseId`, `destWarehouseId` y `estimatedDispatchDate`.
- Las paradas de las rutas tampoco tienen `address`: traen `zone` y `lat`/`lng`.

Donde el front mostraba la dirección (detalle de compra, venta, repartidor), mostrar ahora **chip de zona con su color + referencia + mapa con el pin**.

### 1.4 Planes de suscripción: modelo nuevo

El modelo de planes cambió por completo. Los endpoints viejos se retiraron.

| Antes (v3) | Ahora (v4) |
|---|---|
| `GET /stores/subscription/plans` → `tierName`, `monthlyCost`, `annualCost`, `commissionPercentage` | `GET /plans`. `/stores/subscription/plans` queda como alias. Cada plan trae `options[]` y `benefits[]` |
| `POST /stores/subscription/upgrade { tierName }` | **Retirado** → `POST /stores/me/subscription { planOptionId }` |
| `sellerProfile.subscription` (en `/users/me`) | `sellerProfile.plan` (con `benefits`) + `sellerProfile.planTerms` (comisión vigente) |
| Carrito: `product.seller.subscription` | `product.seller.plan { code, name, salesLimitPerPeriod }` |
| Admin: `POST /admin/subscriptions`, `PATCH /admin/subscriptions/:id` | **Retirados** → `/admin/plans/*` ([§2.6](#26-admin)) |

Pantalla de planes en [§2.3](#23-tienda-dueño-seller).

### 1.5 Cotización y checkout: tarifa de servicio, tipo de delivery y horario

- **Tarifa de servicio +1 Bs por producto distinto.** La cantidad y la talla no suman: 3 unidades del mismo producto = 1 Bs, y dos tallas del mismo producto = 1 Bs. No se suma al precio de catálogo: va como **línea aparte** en el resumen.
  - Campos de la cotización: `serviceFeeAmount`, `serviceFeePerProduct`, `items[].serviceFee`.
  - `totalAmount` y `deliveryOptions[].totalAmount` **ya la incluyen**.
  - También en `PaymentIntent.serviceFeeAmount` y `OrderTicket.serviceFeeAmount`.
  - No se devuelve en disputas. Si el QR se pagó pero nunca se convirtió en compra (vencido o cancelado), se devuelve todo.
- **Tipo de delivery** (`deliveryType?: STANDARD | PRIORITY`) en `POST /cart/quote`, `POST /orders/quote`, `POST /cart/checkout` y `POST /orders`. Selector en [§2.1](#21-comprador-buyer).
- **Horario de recepción** opcional (`receptionFrom`/`receptionTo`) en los mismos cuatro endpoints. Reemplaza al de la dirección solo para esa compra.
- **Campos nuevos en la respuesta de la cotización:**
  - `dropoffZone`, `reception`, `deliveryType`, `deliveryError`, `deliveryOptions[]`.
  - En cada envío: `shipments[].estimatedDispatchDate`, `estimatedDeliveryDate`, `deliveryWindow { from, to }`, `estimatedTravelMinutes`, `warehouseId`.

### 1.6 Estados nuevos del envío

Aparece `AT_WAREHOUSE` (estándar: el paquete está en el depósito) en `Shipment.status` y en `OrderTicket.deliveryStatus`. Si el front tiene un `switch` sobre estos estados, agregarlo. Textos sugeridos en [§4](#4-estados-y-enums-nuevos).

### 1.7 Medidas de talla obligatorias por producto

Antes dependían de la categoría de la tienda. Ahora se exigen si se cumple **cualquiera** de estas condiciones:

- la subcategoría **del producto** define medidas;
- su categoría tiene `requiresMeasurements`;
- la tienda es de una categoría que las exige.

`GET /categories/subcategories/:id/measurement-fields` → `requiresMeasurements` ya aplica esa regla: usarlo para marcar el bloque de medidas como obligatorio. Si un producto ya existe sin medidas y las necesita, no se puede editar sin agregarlas. El mensaje es `Las especificaciones de talla son obligatorias: indica las medidas de cada talla (measurements)`.

### 1.8 Reporte de ganancias: ahora es beneficio de plan

`GET /stores/me/earnings` responde **403** `El reporte de ganancias es un beneficio de suscripción. Mejora tu plan para verlo.` si el plan no tiene `EARNINGS_REPORT`. Mostrar la pantalla bloqueada con un botón a los planes, no un error genérico.

### 1.9 Otros cambios de forma

| Dónde | Cambio |
|---|---|
| `/users/me` → `deliveryProfile` | Nuevo `riderType`: `PRIORITY` o `STANDARD` |
| `/users/me` → `roles` | Puede venir `WAREHOUSE_OPERATOR` (operador del depósito) |
| Notificaciones | Nuevo `type: 'DELIVERY'` (avisos de recojo, depósito, reparto, llegada). Agregar ícono |
| `FeaturedPlacement` | `creditId`, `isReward`. `paymentIntent`/`paymentIntentId` son `null` en los destacados de premio |
| `PATCH /orders/:id/ready` | El `message` recuerda pegar la etiqueta QR (`GET /orders/:id/label`) |
| `POST /delivery/orders/:orderId/pickup` | Sigue existiendo para el prioritario. En el estándar el recojo se hace escaneando la etiqueta ([§2.4](#24-repartidor-delivery)) |

---

## 2. Funciones nuevas por rol

### 2.1 Comprador (`BUYER`)

**Selector de delivery en el checkout**

1. Cotizar (`POST /cart/quote { addressId }` o `/orders/quote`) → `deliveryOptions` siempre trae `[STANDARD, PRIORITY]` con `available`, `reason`, `deliveryAmount` y `totalAmount`.
2. Mostrar las dos opciones. Si una tiene `available: false`, deshabilitarla y mostrar `reason`.
3. Al elegir PRIORITY, volver a cotizar con `deliveryType: 'PRIORITY'` y mandar el mismo valor al checkout.
4. Habilitar «Pagar» solo con `canCheckout: true`.

| | Estándar | Prioritario |
|---|---|---|
| Recorrido | Tienda → depósito → comprador (o → transporte → depósito destino → comprador) | Directo tienda → comprador |
| Tiendas | Varias en un envío | **Una sola** (con productos de varias tiendas no está disponible) |
| Interciudad | Sí | No |
| Cuándo sale | Recojo en la mañana (corte 13:00), reparto en la tarde (14:00–19:00) | Apenas la tienda lo deja listo |
| Fechas en la cotización | `estimatedDispatchDate`, `estimatedDeliveryDate`, `deliveryWindow` | `null` |

Mensajes de no disponible que puede mostrar `reason`:

- STANDARD sin depósito en la zona.
- Horario de recepción que no coincide con el reparto de la tarde.
- PRIORITY con productos de varias tiendas: `El delivery prioritario lleva un solo paquete…`.
- PRIORITY interciudad o sin tarifa en la ciudad.

**Resumen del pedido.** Productos (`itemsAmount`) + envío (`deliveryAmount`) + «Tarifa de servicio» (`serviceFeeAmount`) = `totalAmount`. Para el estándar, mostrar «Entrega estimada: {estimatedDeliveryDate}, entre {deliveryWindow.from} y {deliveryWindow.to}» y «~{estimatedTravelMinutes} min de recorrido».

**Horario de recepción.** En la dirección o por compra. Si el estándar no está disponible por horario, ofrecer cambiarlo o pasar al prioritario.

**Seguimiento en vivo**

- `GET /shipments/:id/tracking` → estado, línea de tiempo (`timeline`), repartidor (solo con el envío `IN_TRANSIT`), `run.stopsAway` («faltan N paradas»), `run.etaAt` y `live { lat, lng, ts, heading }` cuando su entrega es la siguiente parada.
- Socket: `trackShipment { shipmentId }` → `trackingSnapshot` y luego `riderLocationUpdated`, `deliveryProgress`, `riderNear`, `riderArrived` ([§3](#3-tiempo-real)).
- Línea de tiempo por paquete: `GET /shipments/:id/custody`.

**Entrega con QR** (nuevo; el PIN queda de respaldo)

- Con el envío `IN_TRANSIT`: `GET /orders/:orderId/delivery-qr` → `{ code, qrImageBase64, expiresAt }`.
- El QR es de **un solo uso** y vence a los **10 min**. Mostrar la cuenta regresiva y un botón «Generar otro».
- El repartidor lo escanea y la entrega queda confirmada (escrow +24 h).
- Si la cámara falla, el PIN sigue igual: `GET /orders/:id/delivery-code`.

### 2.2 Tienda: preparar pedidos con etiqueta QR (`SELLER` / `STORE_MANAGER`)

1. Pedido pagado → `PATCH /orders/:id/ready` (igual que antes).
2. **Imprimir la etiqueta:** `GET /orders/:orderId/label` → `labelSvg` (300×440, franjas con el color y el código de la zona, QR negro sobre blanco) lista para imprimir, o armar una propia con `code`/`qrImageBase64`/`print`.
3. Pegar la etiqueta al paquete. Si se pierde o se daña: `GET /orders/:orderId/label?reprint=true`. La etiqueta anterior deja de valer.
4. El repartidor la escanea al recoger.

- **Avisos a la tienda:** «Repartidor en camino» al iniciar la ruta de recojo, y `riderNear`/`riderArrived` cuando la tienda es la próxima parada.
- **Posición en vivo:** `riderLocationUpdated` con `type: 'PICKUP'`.

### 2.3 Tienda: dueño (`SELLER`)

**Identidad (rostro + carnet)** — reemplaza a `POST /auth/kyc/upload`, que sigue funcionando pero no conviene usarlo:

1. `POST /identity/verifications { purpose: 'SELLER', ciNumber, consent: true }` → `livenessChallenge`: gesto y código que deben verse en la selfie. Mostrarlo grande antes de la cámara.
2. `PUT /identity/verifications/:id/documents/CI_FRONT`, `/CI_BACK` y `/SELFIE` (multipart `file`, JPG/PNG/WEBP/HEIC, hasta 8 MB). Cada subida devuelve `hasCiFront`/`hasCiBack`/`hasSelfie` para el checklist.
3. `POST /identity/verifications/:id/submit` → `PROCESSING` → `MANUAL_REVIEW` (por ahora decide el admin).
4. Estado: `GET /identity/verifications/me`. Al aprobarse, `kycStatus` pasa a `APPROVED` y llega una notificación.

Los vendedores ya aprobados **no repiten**: tienen una verificación `isLegacy: true` y `APPROVED`.

**Planes y suscripción**

- **Comparar planes:** `GET /plans`. Cada plan trae:
  - `options[]`: `billingPeriod` `NONE` (solo comisión) / `MONTHLY` / `ANNUAL`, `price`, `commissionPercentage`;
  - `benefits[]`: `{ code, label, comingSoon }`. Mostrar `label` tal cual y una etiqueta «Próximamente» si `comingSoon`;
  - límites: `salesLimitPerPeriod` y `activeProductsLimit` (`null` = sin límite).
- **Mi plan:** `GET /stores/me/subscription` → `terms` (plan y comisión que rigen hoy), `benefits`, `current` (ACTIVE/GRACE, con `currentPeriodEnd`, `autoRenew`, `scheduledPlanOption`) y `pending` (PENDING_PAYMENT con su `payment`).
- **Elegir opción:** `POST /stores/me/subscription { planOptionId }`:
  - **paga** → `payment.qrData` (misma pantalla de QR que el checkout; llega `paymentConfirmed` con `purpose: 'SUBSCRIPTION'`);
  - **NONE** → cambio inmediato;
  - **bajar de plan** → `scheduled: true`: se aplica al fin del período. Mostrar el `message`.
- **Renovar:** `POST /stores/me/subscription/renew` → QR. El nuevo período empieza cuando termina el actual.
- **Ajustes:** `PATCH /stores/me/subscription { autoRenew?, cancelAtPeriodEnd? }`. Para descartar un QR pendiente: `DELETE /stores/me/subscription/pending`.
- **Avisos** 7 días y 1 día antes de vencer. Al vencer con renovación automática pasa a `GRACE` (5 días); sin pago, `EXPIRED` y la tienda cae al plan de respaldo.

**Beneficios del plan**

| Beneficio (`code`) | Qué hace el front |
|---|---|
| `EARNINGS_REPORT` | Habilita `GET /stores/me/earnings` (si no, 403: ver [§1.8](#18-reporte-de-ganancias-ahora-es-beneficio-de-plan)) |
| `FEATURED_EVERY_SALES` | Pantalla «Mis premios» (abajo) |
| `LIVES_WITHOUT_VERIFICATION` | Solo se muestra con «Próximamente» (`comingSoon: true`). No hay lógica |

**Premios de destacado (1 gratis cada N ventas)**

- `GET /featured/credits` → `benefitActive`, `progress { salesCounted, salesTarget, remaining, rewardDays }` para la barra de progreso, `available` y `credits[]`.
- **Cuándo cuenta una venta:** cuando el pago se libera a la tienda, una sola vez por orden. Al llegar a N llega la notificación «¡Ganaste un destacado!».
- **Canjear:** `POST /featured/credits/:id/redeem { productId, startsAt? }` → destacado sin pago (`isReward: true`) por los días del premio. Ocupa cupo como uno pagado: sin cupo responde `No hay cupos de destacado disponibles en esas fechas`.

**Valor de compra y ganancia** (6 de octubre; no estaba en v3)

- `costPrice` (opcional, ≥ 0, `null` lo borra) en `POST /products` y `PATCH /products/:id`. **Solo lo ve el dueño**: los encargados no reciben estos campos.
- `GET /products/mine` y la respuesta de crear/editar traen `costPrice`, `commissionPercentage`, `unitNet`, `unitProfit` y `marginPercent`.
- `GET /orders/my-sales` (dueño) trae `unitCost`, `costAmount` y `profit`.
- `GET /stores/me/earnings?from=&to=&groupBy=day|month` (con el beneficio) trae `totals`, `byStatus`, `series[]` y `topProducts[]`. Si `ordersWithoutCost > 0`, avisar «carga el costo de tus productos».

### 2.4 Repartidor (`DELIVERY`)

Hay dos tipos de repartidor, según `deliveryProfile.riderType`. La app debe mostrar flujos distintos.

**Prioritario (`PRIORITY`)** — casi igual que en v3:

1. Pool: `GET /delivery/available` (prioritarios primero) → `POST /delivery/shipments/:id/claim`. Se crea una ruta PRIORITY para el rastreo.
2. En la tienda: **escanear la etiqueta** `POST /handoffs/scan { code, lat?, lng? }` → `action: 'STORE_PICKUP'`. El botón manual `POST /delivery/orders/:orderId/pickup` sigue disponible.
3. `POST /delivery/shipments/:id/start` → en camino.
4. Entrega: escanear el QR del comprador (`POST /handoffs/scan` → `action: 'DELIVERED'`) o PIN (`POST /delivery/shipments/:id/deliver { code }`).

**Estándar (`STANDARD`)** — nuevo, por rutas:

```mermaid
sequenceDiagram
  participant R as Repartidor
  participant API
  R->>API: GET /delivery/runs/available
  R->>API: POST /delivery/runs/:id/accept
  alt ruta de RECOJO (mañana)
    R->>API: POST /delivery/runs/:id/start
    loop cada tienda
      R->>API: POST /handoffs/scan (etiqueta) → STORE_PICKUP
    end
    Note over R,API: vuelve al depósito; el operador recibe cada paquete
  else ruta de ENTREGA (tarde)
    loop en el depósito, cada paquete
      R->>API: POST /handoffs/scan (etiqueta) → LOADED_FOR_DELIVERY
    end
    R->>API: POST /delivery/runs/:id/start
    loop cada comprador
      R->>API: POST /handoffs/scan (QR del comprador) → DELIVERED
    end
  end
```

| Pantalla | Endpoints |
|---|---|
| Rutas disponibles | `GET /delivery/runs/available`: rutas de su zona sin repartidor. En el pool no se ven los datos del comprador |
| Aceptar | `POST /delivery/runs/:id/accept`: una ruta a la vez. Si otro la tomó primero: `Otro repartidor ya tomó esta ruta` |
| Mis rutas | `GET /delivery/runs` (activas), `?all=true` incluye terminadas · `GET /delivery/runs/:id` |
| Detalle | Paradas en orden (`stops[]`), cada una con `zone` (color), `lat`/`lng`, `etaAt`, tienda (`seller.pickupReference`, `pickupPhone`, `pickupHours`) o comprador (`shipment.dropoffReference`, `dropoffPhone`, `buyerName`, `receptionFrom`/`To`). `geometry` (GeoJSON) para dibujar el recorrido; `estimatedMinutes`, `plannedStartAt`, `estimatedEndAt` |
| Iniciar | `POST /delivery/runs/:id/start`. En entrega exige al menos un paquete cargado; los no cargados salen de la ruta (`skipped`) |
| Escanear | `POST /handoffs/scan { code, lat, lng }`: un solo endpoint; la respuesta dice qué pasó en `action` |
| «Llegué» (GPS falla) | `POST /delivery/runs/:id/stops/:stopId/arrived` |
| Recojo fallido | `POST /delivery/runs/:id/stops/:stopId/fail { reason }`. Los pedidos vuelven a la próxima ruta |
| Entrega fallida | `POST /delivery/shipments/:id/fail { reason }` (igual que antes) |

**Ubicación (ambos tipos).** Mientras tenga una ruta activa:

- emitir por socket `riderLocation { lat, lng, accuracy?, heading?, speed?, ts? }` cada 5–10 s;
- sin señal, juntar los puntos y mandarlos al volver con `POST /delivery/location { points: [...] }` (hasta 100);
- sin ruta activa la ubicación no se comparte (`accepted: 0`).

El back detecta «cerca» (≤ 500 m o ETA ≤ 5 min) y «llegó» (≤ 100 m) y avisa a la tienda o al comprador.

**Registro como repartidor** (cualquier usuario):

1. `PUT /delivery/application { riderType?, department, city, vehicleType, licensePlate?, emergencyContactName?, emergencyContactPhone? }`.
2. Verificación de identidad con `purpose: 'RIDER'` ([§2.3](#23-tienda-dueño-seller)). Si ya verificó como vendedor, no la repite.
3. `POST /delivery/application/submit`.
4. Estado: `GET /delivery/application` → `application.status` (`DRAFT`, `SUBMITTED`, `NEEDS_CHANGES` con `rejectionReason`, `APPROVED`, `REJECTED`) e `identity[]`. Al aprobarse recibe el rol `DELIVERY`.

### 2.5 Operador del depósito (`WAREHOUSE_OPERATOR`) — rol nuevo

Lo crea el admin (`POST /admin/warehouses/:id/staff`). Entra con su celular y contraseña como cualquier usuario.

| Pantalla | Endpoints |
|---|---|
| Mi depósito | `GET /warehouse/me`: horarios de recojo y reparto, días hábiles |
| Recibir paquetes | `POST /handoffs/scan { code }` → `WAREHOUSE_RECEIVED` con `shelfCode`, `zone` (color para separar) y `shipmentConsolidated`. Manual: `POST /warehouse/receive { orderId }` |
| Inventario | `GET /warehouse/inventory` → `zones[]` (resumen por color), `shipments[]` (cada uno con `shelfCode`, `packages[]` y `nextStep`: `DELIVERY_RUN`, `DISPATCH_TO_CARRIER` o `WAITING_PACKAGES`) |
| Faltantes | `GET /warehouse/discrepancies` → `notReceived` (recogidos hace más de 6 h y no recibidos, con el repartidor) y `carrierLate` (interciudad atrasados) |
| Interciudad | `POST /warehouse/shipments/:id/dispatch { carrierName, carrierTrackingCode?, carrierReceiptUrl? }` |
| Rutas | `POST /warehouse/runs/generate { types?: ['PICKUP'] \| ['DELIVERY'] }`: recojo solo en la mañana, entrega solo en la tarde. Sin `types` genera lo que esté en horario; fuera de horario responde 400 · `GET /warehouse/runs?status=&type=&date=` |

El estante tiene la forma `LPZ-SOP-1A2B3C`: depósito, zona y envío. Pintar el chip con el color de la zona para que el operador separe por color.

### 2.6 Admin

| Área | Endpoints |
|---|---|
| **Zonas** | `GET /admin/delivery-zones?department&city&includeInactive` (con `_count` de direcciones y tiendas), `POST { department, city, name, code, color, sortOrder? }`, `GET/PATCH /:id`, `DELETE /:id` (desactiva). El color no se repite dentro del área: 409 `El color #X ya lo usa la zona Y` |
| **Depósitos** | `GET/POST /admin/warehouses`, `GET/PATCH /admin/warehouses/:id` (horarios: `routeWindowStart` < `routeCutoff` ≤ `deliveryWindowStart` < `deliveryWindowEnd`, `workDays` 1–7, `maxStopsPerRun`, `maxPackagesPerRun`), `POST /:id/staff` (usuario existente o nuevo), `DELETE /:id/staff/:staffId` |
| **Rutas** | `GET /admin/delivery/runs?warehouseId&status&type&date&page`, `GET /:id`, `PATCH /:id/rider { riderId \| null }`, `POST /:id/cancel` |
| **Mapa en vivo** | `GET /admin/delivery/map?warehouseId|zone` → depósitos, repartidores en línea (posición de los últimos 2 min) y rutas abiertas con paradas |
| **Tipo de repartidor** | `PATCH /admin/delivery/riders/:id { riderType: 'PRIORITY' \| 'STANDARD' }` |
| **Solicitudes de repartidor** | `GET /admin/delivery/applications?status`, `POST /:id/approve`, `PATCH /:id/reject { reason, needsChanges? }` |
| **Identidad** | `GET /admin/identity/verifications?status=MANUAL_REVIEW&purpose`, `GET /:id` (fotos, CI declarado, OCR, `livenessChallenge`, el mismo CI en otras cuentas), `POST /:id/decision { decision: 'APPROVED' \| 'REJECTED', reason? }` |
| **Planes** | `GET/POST /admin/plans`, `GET/PATCH/DELETE /admin/plans/:id`, `POST /:id/options { billingPeriod, price, commissionPercentage }` (crea una opción nueva: las suscripciones vigentes conservan su precio), `DELETE /:id/options/:optionId`. Beneficios: `hasEarningsReport`, `hasLivesWithoutVerification`, `featuredEverySales`, `featuredRewardDays` |
| **Suscripciones** | `GET /admin/plans/subscriptions?status&sellerId&expiringBefore`, `GET /admin/plans/revenue?from&to`, `POST /admin/plans/sellers/:sellerId/assign { planOptionId, charge?, periodStart?, periodEnd?, note? }` |
| **Premios** | `GET /admin/featured/credits?status`. Cancelar un destacado de premio no reembolsa; si no había empezado, el premio vuelve a estar disponible |
| **Tarifas** | `POST /admin/delivery/rates { …, priorityFee? }` (no menor que `fee`; `null` = sin prioritario en esa ciudad) |

### 2.7 Mapas

- `GET /config/maps` → `{ provider, mapboxPublicToken, styleUrl, optimizationV2 }`.
- **Hoy `mapboxPublicToken` es `null`**: todavía no hay token de Mapbox. Mientras tanto, el front debe funcionar sin mapa base de Mapbox: otro proveedor de teselas (p. ej. OpenStreetMap con Leaflet o MapLibre) o, al menos, el selector de pin con coordenadas.
- Las rutas del back usan el proveedor `LOCAL`: línea recta con una velocidad promedio. La `geometry` es una línea entre paradas, no sigue las calles.
- Cuando se cargue el token, no cambia nada en la API: solo `provider` pasa a `MAPBOX` y la `geometry` sigue las calles.

---

## 3. Tiempo real

Mismo servidor Socket.IO que el chat (ver [04-tiempo-real.md](04-tiempo-real.md)). Eventos nuevos:

| Evento | Dirección | Payload | Quién |
|---|---|---|---|
| `riderLocation` | repartidor → servidor | `{ lat, lng, accuracy?, heading?, speed?, ts? }` | Repartidor con ruta activa. Ack: `{ ok, accepted }` |
| `trackShipment` / `untrackShipment` | cliente → servidor | `{ shipmentId }` | Comprador, tienda o admin del envío. Ack: `{ ok }` |
| `trackingSnapshot` | servidor → cliente | igual que `GET /shipments/:id/tracking` | Quien llamó a `trackShipment` |
| `riderLocationUpdated` | servidor → cliente | `{ runId, stopId, lat, lng, heading, speed, ts, distanceM, etaSeconds, type: 'PICKUP' \| 'DROPOFF', shipmentId? }` | Tienda (si su recojo es la siguiente parada), comprador y sala del envío (si su entrega es la siguiente). Máx. 1 cada 5 s |
| `deliveryProgress` | servidor → cliente | `{ shipmentId, runId, stopsAway, etaAt }` | Comprador, al avanzar la ruta |
| `riderNear` | servidor → cliente | comprador: `{ shipmentId, runId, etaSeconds }` · tienda: `{ runId, stopId, etaSeconds }` | Una sola vez por parada |
| `riderArrived` | servidor → cliente | comprador: `{ shipmentId, runId }` · tienda: `{ runId, stopId }` | Una sola vez por parada |

- `paymentConfirmed` también llega para el pago de una suscripción (`purpose: 'SUBSCRIPTION'`).
- `shipmentUpdated` llega en los cambios nuevos: recibido en depósito, cargado, despachado al transporte.
- `riderNear` y `riderArrived` también llegan como notificación in-app (`type: 'DELIVERY'`) y como push si FCM está configurado.

---

## 4. Estados y enums nuevos

| Enum | Valores nuevos | Texto sugerido |
|---|---|---|
| `DeliveryStatus` | `AT_WAREHOUSE` | «En el depósito» |
| `Role` | `WAREHOUSE_OPERATOR` | «Operador de depósito» |
| `PaymentPurpose` | `SUBSCRIPTION` | — |
| `DeliveryType` | `STANDARD`, `PRIORITY` | «Estándar», «Prioritario» |
| `RiderType` | `PRIORITY`, `STANDARD` | — |
| `RunType` / `RunStatus` | `PICKUP`, `DELIVERY`, `PRIORITY` / `PLANNED`, `ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` | «Recojo», «Entrega» / «Disponible», «Asignada», «En curso», «Terminada», «Cancelada» |
| `StopType` / `StopStatus` | `STORE_PICKUP`, `WAREHOUSE`, `BUYER_DROPOFF` / `PENDING`, `ARRIVED`, `DONE`, `FAILED`, `SKIPPED` | — |
| `CustodyEventType` | `STORE_PICKUP`, `WAREHOUSE_RECEIVED`, `LOADED_FOR_DELIVERY`, `DISPATCHED_TO_CARRIER`, `DEST_WAREHOUSE_RECEIVED`, `DELIVERED`, `DELIVERY_FAILED`, `RETURNED_TO_WAREHOUSE` | «Recogido en la tienda», «Recibido en el depósito», «Salió a reparto», «Viaja a tu ciudad», «Llegó a tu ciudad», «Entregado», «Entrega fallida», «Volvió al depósito» |
| `HandoffMethod` | `QR`, `PIN`, `MANUAL` | — |
| `BillingPeriod` | `NONE`, `MONTHLY`, `ANNUAL` | «Solo comisión», «Mensual», «Anual» |
| `SellerSubscriptionStatus` | `PENDING_PAYMENT`, `ACTIVE`, `GRACE`, `EXPIRED`, `CANCELLED` | «Pendiente de pago», «Activa», «En gracia», «Vencida», «Cancelada» |
| `FeaturedCreditStatus` | `AVAILABLE`, `USED`, `REVOKED` | «Disponible», «Usado», «Revocado» |
| `IdentityPurpose` / `IdentityStatus` | `SELLER`, `RIDER` / `PENDING`, `PROCESSING`, `MANUAL_REVIEW`, `APPROVED`, `REJECTED` | — / «Faltan fotos», «Verificando», «En revisión», «Aprobada», «Rechazada» |
| `RiderApplicationStatus` | `DRAFT`, `SUBMITTED`, `NEEDS_CHANGES`, `APPROVED`, `REJECTED` | «Borrador», «Enviada», «Requiere cambios», «Aprobada», «Rechazada» |
| Notificación `type` | `DELIVERY` | — |

Recorrido del envío **estándar**:

- Local: `AWAITING_STORE` → `READY_FOR_PICKUP` → **`AT_WAREHOUSE`** → `IN_TRANSIT` → `DELIVERED`.
- Interciudad: … `AT_WAREHOUSE` → `WITH_CARRIER` → `AT_DEST_CITY` → `IN_TRANSIT` → `DELIVERED`.

Cada paquete (orden) pasa además por `PICKED_UP` entre `READY_FOR_PICKUP` y `AT_WAREHOUSE`.

Recorrido del **prioritario** (igual que v3): `AWAITING_STORE` → `READY_FOR_PICKUP` → `ASSIGNED` → `PICKED_UP` → `IN_TRANSIT` → `DELIVERED`. Diagramas completos en [05-estados-y-reglas.md](05-estados-y-reglas.md).

---

## 5. Cuentas de staging

Con `SEED_TEST_ACCOUNTS=true npx prisma db seed` (nunca en producción). Contraseña: `SEED_TEST_PASSWORD`, o `Jota12345!` si no se definió. El login es por celular.

| Cuenta | Celular | Para probar |
|---|---|---|
| `admin@jota.test` | +59170000001 | Admin |
| `comprador@jota.test` | +59170000002 | Comprador con direcciones (zona + pin) |
| `tienda@jota.test` | +59170000003 | Tienda en La Paz con zona + pin, plan OFICIAL anual |
| `encargado@jota.test` | +59170000004 | Encargado de esa tienda |
| `tienda.scz@jota.test` | +59170000005 | Tienda en Santa Cruz (interciudad) |
| `repartidor.lpz@jota.test` | +59170000006 | Repartidor PRIORITY (La Paz) |
| `repartidor.elalto@jota.test` | +59170000007 | Repartidor STANDARD (El Alto, misma área que La Paz) |
| `repartidor.scz@jota.test` | +59170000008 | Repartidor STANDARD (Santa Cruz) |
| `deposito@jota.test` | +59170000009 | Operador del depósito LPZ |

Zonas de ejemplo: La Paz (Centro, Sopocachi, Zona Sur, Miraflores), El Alto (Ciudad Satélite) y Santa Cruz (Centro, Equipetrol). Depósitos: LPZ y SCZ.

**Probar el reparto fuera de horario:** el admin puede generar rutas con `POST /warehouse/runs/generate?warehouseId=…&force=true`. Para ver la liberación del escrow sin esperar 24 h, staging puede usar `ESCROW_CONFIRMATION_HOURS=1`.

---

## 6. Pendientes que afectan al front

| Tema | Estado | Qué hacer en el front |
|---|---|---|
| Token de Mapbox | Sin token: `mapboxPublicToken: null`, rutas en línea recta | Mapa con otro proveedor de teselas mientras tanto ([§2.7](#27-mapas)) |
| Verificación facial automática | Por ahora decide el admin (MANUAL) | Mostrar «En revisión, te avisaremos» tras enviar |
| Push (FCM) | El back ya envía si se configuran las credenciales de Firebase | Seguir registrando el token (`POST /users/me/devices`) |
| Lives | Solo el beneficio visible | Etiqueta «Próximamente» |
| Fotos de identidad | El storage debe servirlas en privado | No mostrar URLs de identidad fuera del admin |
