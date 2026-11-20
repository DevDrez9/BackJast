# 05 · Estados, reglas de negocio y enums

## Pago de cada orden (`OrderTicket.paymentStatus`) — el escrow

```mermaid
stateDiagram-v2
  [*] --> AWAITING_QR: checkout (QR de 15 min)
  AWAITING_QR --> HELD_IN_ESCROW: pago confirmado (todas las órdenes del QR a la vez)
  AWAITING_QR --> REFUNDED: QR vencido o cancelado, sin cobro (stock devuelto)
  REFUNDED --> HELD_IN_ESCROW: pago tardío recuperado (QR vencido hace < 48 h y con stock)
  HELD_IN_ESCROW --> PROCESSING_PAYOUT: 24 h después de la entrega, o el comprador confirma
  HELD_IN_ESCROW --> DISPUTED: disputa, entrega fallida o sin entrega en plazo
  PROCESSING_PAYOUT --> RELEASED_TO_SELLER: la pasarela confirma el pago al vendedor
  PROCESSING_PAYOUT --> HELD_IN_ESCROW: pago rechazado o 5 fallos
  DISPUTED --> HELD_IN_ESCROW: admin reintenta la entrega
  DISPUTED --> REFUNDED: admin REFUND_BUYER
  DISPUTED --> PROCESSING_PAYOUT: admin RELEASE_TO_SELLER o PARTIAL_REFUND
  RELEASED_TO_SELLER --> [*]
  REFUNDED --> [*]
```

| Estado | Texto para el comprador | Texto para la tienda |
|---|---|---|
| `AWAITING_QR` | Pendiente de pago | Esperando pago |
| `HELD_IN_ESCROW` | Pagado (protegido) | Pagado — prepara el pedido |
| `PROCESSING_PAYOUT` | Completado | Transfiriendo a tu cuenta |
| `RELEASED_TO_SELLER` | Completado | Cobrado |
| `REFUNDED` | Cancelado / reembolsado | Cancelado |
| `DISPUTED` | En disputa | En disputa (fondos congelados) |

## QR (`PaymentIntent.status`)

| Estado | Significado |
|---|---|
| `AWAITING_PAYMENT` | QR vigente esperando pago |
| `PAID` | Pagado |
| `EXPIRED` | Venció sin pago confirmado. Un pago tardío puede **recuperar** la compra |
| `CANCELLED` | El comprador (o admin) lo canceló. Un pago tardío se **devuelve** siempre |
| `PARTIALLY_REFUNDED` / `REFUNDED` | Hubo reembolsos parciales / totales contra ese QR |

Un QR cubre una de tres cosas (`purpose`):

- `CHECKOUT`: todo un checkout, con sus órdenes y envíos.
- `FEATURED`: una compra de destacado.
- `SUBSCRIPTION`: el pago de un plan.

Su `id` es el `transactionId` que maneja la pasarela. Total de un checkout = `itemsAmount + deliveryAmount + serviceFeeAmount`.

## Envío (`Shipment.status`)

Hay dos recorridos según `deliveryType`.

**Estándar** (todo pasa por el depósito; los paquetes se recogen en rutas de la mañana y se reparten en rutas de la tarde):

```mermaid
stateDiagram-v2
  [*] --> AWAITING_STORE: pagado
  AWAITING_STORE --> READY_FOR_PICKUP: todas las tiendas marcaron listo
  READY_FOR_PICKUP --> AT_WAREHOUSE: el depósito recibió todos los paquetes
  AT_WAREHOUSE --> IN_TRANSIT: local: cargado en la ruta de entrega
  AT_WAREHOUSE --> WITH_CARRIER: interciudad: despachado al transporte
  WITH_CARRIER --> AT_DEST_CITY: recibido en el depósito de destino
  AT_DEST_CITY --> IN_TRANSIT: cargado en la ruta de entrega de destino
  IN_TRANSIT --> DELIVERED: QR del comprador o PIN (empiezan las 24 h)
  IN_TRANSIT --> FAILED_DELIVERY: no se pudo entregar
  FAILED_DELIVERY --> AT_WAREHOUSE: vuelve al depósito (local)
  FAILED_DELIVERY --> AT_DEST_CITY: vuelve al depósito de destino
  FAILED_DELIVERY --> IN_TRANSIT: el admin reintenta
  FAILED_DELIVERY --> RETURNED_TO_STORE: el admin lo devuelve
```

**Prioritario** (un paquete, directo de la tienda al comprador, solo local):

```mermaid
stateDiagram-v2
  [*] --> AWAITING_STORE: pagado
  AWAITING_STORE --> READY_FOR_PICKUP: la tienda marcó listo
  READY_FOR_PICKUP --> ASSIGNED: un repartidor PRIORITY lo toma del pool
  ASSIGNED --> PICKED_UP: escaneó la etiqueta en la tienda
  PICKED_UP --> IN_TRANSIT: sale rumbo al comprador
  IN_TRANSIT --> DELIVERED: QR del comprador o PIN
  IN_TRANSIT --> FAILED_DELIVERY
```

Cada **paquete** (`OrderTicket.deliveryStatus`) tiene su propio estado. En el estándar pasa por `READY_FOR_PICKUP` → `PICKED_UP` (recogido en la ruta) → `AT_WAREHOUSE` (con `shelfCode` y `warehouseId`) → … El envío avanza cuando llegan **todos** sus paquetes.

Los envíos estándar creados antes del depósito (sin `originWarehouseId`) siguen el recorrido viejo: pool → `ASSIGNED` → `PICKED_UP` → …

| Quién | Transición | Endpoint |
|---|---|---|
| Tienda | paquete → `READY_FOR_PICKUP` | `PATCH /orders/:id/ready` |
| Repartidor estándar | paquete → `PICKED_UP` | `POST /handoffs/scan` (etiqueta, en su ruta de recojo) |
| Operador del depósito | paquete → `AT_WAREHOUSE` / `AT_DEST_CITY` | `POST /handoffs/scan` · `POST /warehouse/receive` |
| Operador del depósito | → `WITH_CARRIER` | `POST /warehouse/shipments/:id/dispatch` |
| Repartidor estándar | → `IN_TRANSIT` (al cargar el último paquete) | `POST /handoffs/scan` (etiqueta, en su ruta de entrega) |
| Repartidor prioritario | → `ASSIGNED` | `POST /delivery/shipments/:id/claim` |
| Repartidor prioritario | → `PICKED_UP` | `POST /handoffs/scan` · `POST /delivery/orders/:orderId/pickup` |
| Repartidor prioritario | → `IN_TRANSIT` | `POST /delivery/shipments/:id/start` |
| Repartidor | → `DELIVERED` | `POST /handoffs/scan` (QR del comprador) · `POST /delivery/shipments/:id/deliver { code }` |
| Repartidor / admin | → `FAILED_DELIVERY` | `POST /delivery/shipments/:id/fail` · `POST /admin/delivery/shipments/:id/fail` |
| Admin | → `IN_TRANSIT` / `RETURNED_TO_STORE` | `POST /admin/delivery/shipments/:id/retry` · `/return` |

## Rutas (`DeliveryRun`)

| `type` | Qué es | Cuándo |
|---|---|---|
| `PICKUP` | Depósito → tiendas de una zona → depósito | Mañana (`routeWindowStart`–`routeCutoff`, 08:00–13:00). En el corte se genera sola la última ronda |
| `DELIVERY` | Depósito → compradores de una zona, ordenados por su horario de recepción | Tarde (`deliveryWindowStart`–`deliveryWindowEnd`, 14:00–19:00). Al empezar la tarde se generan solas |
| `PRIORITY` | Tienda → comprador (un envío prioritario) | Se crea al tomar el envío; sirve para el rastreo y los avisos |

`status`: `PLANNED` (sin repartidor) → `ASSIGNED` → `IN_PROGRESS` → `COMPLETED` (o `CANCELLED`).

Paradas (`RunStop`):

- `type`: `STORE_PICKUP`, `BUYER_DROPOFF` o `WAREHOUSE`.
- `status`: `PENDING` → `ARRIVED` → `DONE` / `FAILED` / `SKIPPED`.
- Cada parada trae su `zone`, su pin y su `etaAt`.

Lo que queda listo antes del corte se entrega **esa misma tarde**. Lo que llega después sale al **día hábil siguiente**. Un envío cuyo horario de recepción ya pasó también sale al día hábil siguiente (`skipped.outsideReceptionWindow`).

## Zonas

Hay dos niveles:

| Nivel | Qué es | Para qué |
|---|---|---|
| **Área de reparto** (fija, en el código) | Ciudad o área metropolitana. La Paz y El Alto son la misma área | Envío **local** (misma área) o **interciudad**; qué depósito atiende |
| **Zona** (la escribe el admin, con color) | Barrio o sector dentro de una ciudad: «Sopocachi», «Zona Sur»… | Dirección del comprador, recojo de la tienda, etiqueta y estante por color, ruteo |

Áreas metropolitanas:

| Departamento | Área |
|---|---|
| La Paz | La Paz, El Alto, Viacha, Achocalla, Mecapaca, Palca |
| Cochabamba | Cochabamba, Sacaba, Quillacollo, Tiquipaya, Colcapirhua, Vinto, Sipe Sipe |
| Santa Cruz | Santa Cruz, Warnes, La Guardia, Cotoca, El Torno, Porongo |
| Chuquisaca | Sucre, Yotala |
| Tarija | Tarija, San Lorenzo |

Cualquier otra ciudad es su propia área (por ejemplo, Montero u Oruro).

Reglas de las zonas del admin:

- Pertenecen a una ciudad.
- El color (`#RRGGBB`) no se repite entre las zonas activas del mismo área.
- `textColor` (negro o blanco) es el que se lee sobre el color.
- Una zona desactivada bloquea el checkout de las direcciones que la usan hasta que elijan otra.

## Costos

| Concepto | Cómo se calcula |
|---|---|
| Delivery estándar local | Tarifa fija de la ciudad de origen (`DeliveryRate.fee`: por ciudad → por departamento → general). Varias tiendas del mismo área en un envío pagan un solo delivery, con la tarifa más alta |
| Delivery prioritario | `DeliveryRate.priorityFee` de esa misma tarifa. `null` = no hay prioritario en esa ciudad. Solo local y una sola tienda |
| Interciudad | Tarifa fija de origen + `shippingFee` + `extraDeliveryFee` (`IntercityRate` por par de departamentos). Solo estándar |
| Tarifa de servicio | **1 Bs por producto distinto** del checkout (`SERVICE_FEE_PER_PRODUCT`). La cantidad y la talla no suman. No se devuelve en disputas |
| Comisión | La del plan de la tienda, congelada en la orden al comprar (`OrderTicket.commissionPercentage`) |
| Pago al vendedor | `order.totalAmount − comisión`. `totalAmount` es solo el producto: el envío y la tarifa de servicio quedan en la plataforma |

Sin tarifa configurada, o sin depósito en el área para el estándar, la cotización marca esa opción como no disponible con el motivo.

## Planes y suscripciones

Comisión vigente: la `commissionSnapshot` de la suscripción `ACTIVE`/`GRACE`; si no hay, la opción `NONE` del plan de la tienda (o la del plan por defecto).

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT: elige una opción paga (QR)
  PENDING_PAYMENT --> ACTIVE: pagó
  PENDING_PAYMENT --> CANCELLED: la descartó o eligió otra
  ACTIVE --> ACTIVE: renovó (el período nuevo empieza al terminar el actual)
  ACTIVE --> GRACE: venció con renovación automática y sin pago
  GRACE --> ACTIVE: pagó la renovación
  GRACE --> EXPIRED: terminó la gracia (5 días)
  ACTIVE --> EXPIRED: venció sin renovación automática
  EXPIRED --> [*]: la tienda pasa al plan de respaldo o al plan por defecto
```

- Subir de plan es inmediato (sin prorrateo). Bajar de plan queda programado para el fin del período (`scheduledPlanOption`).
- Avisos 7 días y 1 día antes de vencer.
- Si el admin cambia el precio o la comisión, se crea una opción nueva: las suscripciones vigentes conservan su snapshot hasta renovar.

## Identidad y registro de repartidores

| Verificación (`IdentityVerification.status`) | Significado |
|---|---|
| `PENDING` | Creada; faltan fotos |
| `PROCESSING` | Enviada; OCR y proveedor en curso |
| `MANUAL_REVIEW` | La decide un admin (con `IDENTITY_PROVIDER=MANUAL`, siempre) |
| `APPROVED` / `REJECTED` | Decidida. Un vendedor aprobado pasa a `kycStatus = APPROVED` |

Reglas:

- Un CI aprobado no puede aprobarse en otra cuenta.
- Las fotos se borran 30 días después de la decisión.
- Los vendedores aprobados antes del módulo tienen una verificación `isLegacy` y no repiten.

Solicitud de repartidor (`RiderApplication.status`): `DRAFT` → `SUBMITTED` → `APPROVED` (crea el perfil y el rol `DELIVERY`) / `NEEDS_CHANGES` (vuelve a editar y enviar) / `REJECTED`.

## Plazos y límites

| Regla | Valor |
|---|---|
| Vigencia del QR de pago | 15 min |
| Recuperar una compra con pago tardío | hasta 48 h después de vencer el QR (`LATE_PAYMENT_RECOVERY_HOURS`) |
| Reportar el pago de un QR vencido | hasta 7 días, solo el último QR (`LATE_PAYMENT_CLAIM_DAYS`) |
| Ventana para reclamar tras la entrega | 24 h (`ESCROW_CONFIRMATION_HOURS`) |
| Auto-disputa por falta de entrega | 14 días (local) · días estimados + 7 (interciudad) |
| QR de entrega del comprador | un solo uso, 10 min (`DELIVERY_QR_TTL_SECONDS`) |
| Intentos de PIN | 5 |
| Recojo / reparto | 08:00–13:00 / 14:00–19:00, lunes a sábado (por depósito) |
| Horario de recepción del comprador | ambos extremos o ninguno; mínimo 60 min; debe coincidir ≥ 60 min con el reparto (`RECEPTION_MIN_OVERLAP_MINUTES`) |
| Paradas / paquetes por ruta | 10 / 30 (por depósito) |
| Paquete recogido sin llegar al depósito | se marca como faltante a las 6 h (`WAREHOUSE_MISSING_HOURS`) |
| Aviso «cerca» / «llegó» | ≤ 500 m o ≤ 5 min / ≤ 100 m |
| Posición en vivo | se descarta a los 2 min sin puntos; historial 60 días |
| Gracia de la suscripción | 5 días (`SUBSCRIPTION_GRACE_DAYS`) |
| Premio de destacado | 1 cada N ventas liberadas (100 en el seed), 7 días |
| Encargados activos por tienda | 4 |
| Direcciones por comprador | 10 |
| Imágenes por producto | 5, de 5 MB |
| Fotos de identidad | JPG/PNG/WEBP/HEIC, hasta 8 MB |
| Tallas con medidas por producto | 20 |
| Login fallido | 5 intentos → bloqueo de 15 min |
| Strikes en chat | 3 → cuenta baneada |
| Vista contada | 1 por visitante cada 30 min (no cuentan el dueño ni sus encargados) |
| Liberación del escrow | revisión cada 10 min tras vencer el plazo |
| Tallas | Si el producto tiene `measurements.sizes`, la compra exige `size` (una de esas claves). Stock único por producto: las tallas suman |
| Favoritos por usuario | 500 |

## Enums

| Enum | Valores |
|---|---|
| `Role` | `ADMIN`, `SUPPORT`, `SELLER`, `BUYER`, `DELIVERY`, `STORE_MANAGER`, `WAREHOUSE_OPERATOR` |
| `AccountStatus` | `PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `BANNED` |
| `BolivianDepartment` | `LA_PAZ`, `COCHABAMBA`, `SANTA_CRUZ`, `ORURO`, `POTOSI`, `TARIJA`, `CHUQUISACA`, `BENI`, `PANDO` |
| `KycStatus` | `UNVERIFIED`, `PENDING`, `APPROVED`, `REJECTED`, `MANUAL_REVIEW` |
| `ProductStatus` | `ACTIVE`, `PAUSED`, `BANNED` |
| `PaymentStatus` | `AWAITING_QR`, `HELD_IN_ESCROW`, `PROCESSING_PAYOUT`, `RELEASED_TO_SELLER`, `REFUNDED`, `DISPUTED` |
| `IntentStatus` | `AWAITING_PAYMENT`, `PAID`, `EXPIRED`, `CANCELLED`, `PARTIALLY_REFUNDED`, `REFUNDED` |
| `PaymentPurpose` | `CHECKOUT`, `FEATURED`, `SUBSCRIPTION` |
| `DeliveryType` | `STANDARD`, `PRIORITY` |
| `DeliveryStatus` | `AWAITING_STORE`, `READY_FOR_PICKUP`, `ASSIGNED`, `PICKED_UP`, `AT_WAREHOUSE`, `WITH_CARRIER`, `AT_DEST_CITY`, `IN_TRANSIT`, `DELIVERED`, `FAILED_DELIVERY`, `RETURNED_TO_STORE` |
| `RiderType` | `PRIORITY`, `STANDARD` |
| `RunType` / `RunStatus` | `PICKUP`, `DELIVERY`, `PRIORITY` / `PLANNED`, `ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` |
| `StopType` / `StopStatus` | `STORE_PICKUP`, `WAREHOUSE`, `BUYER_DROPOFF` / `PENDING`, `ARRIVED`, `DONE`, `FAILED`, `SKIPPED` |
| `CustodyEventType` | `STORE_PICKUP`, `WAREHOUSE_RECEIVED`, `LOADED_FOR_DELIVERY`, `DISPATCHED_TO_CARRIER`, `DEST_WAREHOUSE_RECEIVED`, `DELIVERED`, `DELIVERY_FAILED`, `RETURNED_TO_WAREHOUSE` |
| `HandoffMethod` | `QR`, `PIN`, `MANUAL` |
| `BillingPeriod` | `NONE`, `MONTHLY`, `ANNUAL` |
| `SellerSubscriptionStatus` | `PENDING_PAYMENT`, `ACTIVE`, `GRACE`, `EXPIRED`, `CANCELLED` |
| Beneficio de plan (`benefits[].code`) | `EARNINGS_REPORT`, `FEATURED_EVERY_SALES`, `LIVES_WITHOUT_VERIFICATION` (próximamente) |
| `FeaturedCreditStatus` | `AVAILABLE`, `USED`, `REVOKED` |
| `IdentityPurpose` / `IdentityStatus` | `SELLER`, `RIDER` / `PENDING`, `PROCESSING`, `MANUAL_REVIEW`, `APPROVED`, `REJECTED` |
| `RiderApplicationStatus` | `DRAFT`, `SUBMITTED`, `NEEDS_CHANGES`, `APPROVED`, `REJECTED` |
| `ChatStage` | `CONSULTA_NUEVA`, `POR_CONCRETAR`, `VENTA_CONCLUIDA`, `CERRADO_DISPUTA` |
| `MessageKind` | `BUYER`, `SELLER`, `STAFF`, `AUTO_REPLY`, `SYSTEM` |
| `OfferDiscountType` / `OfferStatus` | `PERCENTAGE`, `FIXED_AMOUNT` / `ACTIVE`, `EXPIRED`, `SOLD_OUT`, `CANCELLED` |
| `FeaturedTarget` / `PlacementStatus` | `PRODUCT`, `STORE` / `AWAITING_PAYMENT`, `SCHEDULED`, `ACTIVE`, `EXPIRED`, `CANCELLED` |
| `ViewTarget` | `PRODUCT`, `STORE` |
| `BuyerTier` | `FRECUENTE`, `ACTIVO`, `DESTACADO`, `PREMIUM` |
| `SupportEntityType` (usables) | `ORDER` (disputa), `REVIEW` (reportar reseña), `PAYMENT` (pago de QR vencido; lo crea `/payment-intents/:id/report-payment`) |
| `SupportTicketStatus` | `OPEN`, `IN_PROGRESS`, `RESOLVED`, `CLOSED` |
| Ticket `resolutionAction` | `REFUND_BUYER`, `PARTIAL_REFUND`, `RELEASE_TO_SELLER`, `REMOVE_REVIEW`, `DISMISS`, `DELIVERY_RETRY`, `PAYMENT_CONFIRMED`, `PAYMENT_RECOVERED`, `PAYMENT_REFUNDED`, `PAYMENT_REFUND_FAILED`, `PAYMENT_REJECTED` |
| `DevicePlatform` | `ANDROID`, `IOS`, `WEB` |
| Notificación `type` | `SYSTEM`, `ORDER`, `PAYMENT`, `CHAT`, `DELIVERY` |
