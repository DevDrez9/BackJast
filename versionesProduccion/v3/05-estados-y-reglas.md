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
  PROCESSING_PAYOUT --> HELD_IN_ESCROW: pago rechazado o 5 fallos (reintento manual)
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

Un QR cubre todo un checkout (todas sus órdenes y envíos) o una compra de destacado. Su `id` es el `transactionId` que maneja la pasarela.

## Envío (`Shipment.status`; cada orden copia el estado en `deliveryStatus`)

```mermaid
stateDiagram-v2
  [*] --> AWAITING_STORE: pagado
  AWAITING_STORE --> READY_FOR_PICKUP: todas las tiendas del envío marcaron listo
  READY_FOR_PICKUP --> ASSIGNED: un repartidor lo toma (o el admin asigna)
  ASSIGNED --> PICKED_UP: recogido en todas las tiendas
  PICKED_UP --> IN_TRANSIT: local
  PICKED_UP --> WITH_CARRIER: interciudad (bus / encomienda)
  WITH_CARRIER --> AT_DEST_CITY: el admin marca la llegada
  AT_DEST_CITY --> IN_TRANSIT: el repartidor de destino lo toma
  IN_TRANSIT --> DELIVERED: PIN correcto (empiezan las 24 h)
  IN_TRANSIT --> FAILED_DELIVERY: no se pudo entregar
  FAILED_DELIVERY --> IN_TRANSIT: el admin reintenta
  FAILED_DELIVERY --> RETURNED_TO_STORE: el admin lo devuelve
```

| Quién | Transición | Endpoint |
|---|---|---|
| Tienda | → `READY_FOR_PICKUP` | `PATCH /orders/:id/ready` |
| Repartidor | → `ASSIGNED` / `AT_DEST_CITY` → `IN_TRANSIT` | `POST /delivery/shipments/:id/claim` |
| Repartidor | → `PICKED_UP` | `POST /delivery/orders/:orderId/pickup` |
| Repartidor | → `IN_TRANSIT` (local) | `POST /delivery/shipments/:id/start` |
| Repartidor | → `WITH_CARRIER` (interciudad) | `POST /delivery/shipments/:id/dispatch` |
| Admin | → `AT_DEST_CITY` | `POST /admin/delivery/shipments/:id/arrived` |
| Repartidor | → `DELIVERED` | `POST /delivery/shipments/:id/deliver` |
| Repartidor / admin | → `FAILED_DELIVERY` | `POST /delivery/shipments/:id/fail` · `POST /admin/delivery/shipments/:id/fail` |
| Admin | → `IN_TRANSIT` / `RETURNED_TO_STORE` | `POST /admin/delivery/shipments/:id/retry` · `/return` |

## Zonas de reparto

Un envío es **local** si la tienda y el comprador están en la misma zona; si no, es **interciudad**. Las áreas metropolitanas son una sola zona:

| Departamento | Zona |
|---|---|
| La Paz | La Paz, El Alto, Viacha, Achocalla, Mecapaca, Palca |
| Cochabamba | Cochabamba, Sacaba, Quillacollo, Tiquipaya, Colcapirhua, Vinto, Sipe Sipe |
| Santa Cruz | Santa Cruz, Warnes, La Guardia, Cotoca, El Torno, Porongo |
| Chuquisaca | Sucre, Yotala |
| Tarija | Tarija, San Lorenzo |

Cualquier otra ciudad es su propia zona (por ejemplo, Montero u Oruro). La lista está en `src/delivery/zones.ts`.

## Costos de envío

| Caso | Costo |
|---|---|
| Local | Tarifa fija de la ciudad de origen (`DeliveryRate`: por ciudad → por departamento → general) |
| Varias tiendas de la misma zona en un envío | Un solo delivery, con la tarifa más alta de sus ciudades |
| Interciudad | Tarifa fija de origen + `shippingFee` + `extraDeliveryFee` (`IntercityRate` por par de departamentos) |
| Sin tarifa configurada | El checkout falla («No hay una tarifa de delivery configurada…» / «No hay envíos disponibles entre estas ciudades») |

El costo de envío lo cobra la plataforma; a los repartidores se les paga fuera de la app (`GET /admin/delivery/report`).

## Plazos y límites

| Regla | Valor |
|---|---|
| Vigencia del QR | 15 min |
| Recuperar una compra con pago tardío | hasta 48 h después de vencer el QR (`LATE_PAYMENT_RECOVERY_HOURS`) |
| Reportar el pago de un QR vencido | hasta 7 días, solo el último QR (`LATE_PAYMENT_CLAIM_DAYS`) |
| Ventana para reclamar tras la entrega | 24 h (`ESCROW_CONFIRMATION_HOURS`) |
| Auto-disputa por falta de entrega | 14 días (local) · días estimados + 7 (interciudad) |
| Intentos de PIN | 5 |
| Encargados activos por tienda | 4 |
| Direcciones por comprador | 10 |
| Imágenes por producto | 5, de 5 MB |
| Tallas con medidas por producto | 20 |
| Login fallido | 5 intentos → bloqueo de 15 min |
| Strikes en chat | 3 → cuenta baneada |
| Vista contada | 1 por visitante cada 30 min (no cuentan el dueño ni sus encargados) |
| Pago al vendedor | `order.totalAmount − comisión`, con el % congelado en la orden al comprar (`commissionPercentage`) |
| Liberación del escrow | revisión cada 10 min tras vencer el plazo |
| Tallas | Si el producto tiene `measurements.sizes`, la compra exige `size` (una de esas claves). Stock único por producto: las tallas suman |
| Favoritos por usuario | 500 |

## Enums

| Enum | Valores |
|---|---|
| `Role` | `ADMIN`, `SUPPORT`, `SELLER`, `BUYER`, `DELIVERY`, `STORE_MANAGER` |
| `AccountStatus` | `PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `BANNED` |
| `BolivianDepartment` | `LA_PAZ`, `COCHABAMBA`, `SANTA_CRUZ`, `ORURO`, `POTOSI`, `TARIJA`, `CHUQUISACA`, `BENI`, `PANDO` |
| `KycStatus` | `UNVERIFIED`, `PENDING`, `APPROVED`, `REJECTED`, `MANUAL_REVIEW` |
| `ProductStatus` | `ACTIVE`, `PAUSED`, `BANNED` |
| `PaymentStatus` | `AWAITING_QR`, `HELD_IN_ESCROW`, `PROCESSING_PAYOUT`, `RELEASED_TO_SELLER`, `REFUNDED`, `DISPUTED` |
| `IntentStatus` | `AWAITING_PAYMENT`, `PAID`, `EXPIRED`, `CANCELLED`, `PARTIALLY_REFUNDED`, `REFUNDED` |
| `PaymentPurpose` | `CHECKOUT`, `FEATURED` |
| `DeliveryStatus` | `AWAITING_STORE`, `READY_FOR_PICKUP`, `ASSIGNED`, `PICKED_UP`, `WITH_CARRIER`, `AT_DEST_CITY`, `IN_TRANSIT`, `DELIVERED`, `FAILED_DELIVERY`, `RETURNED_TO_STORE` |
| `ChatStage` | `CONSULTA_NUEVA`, `POR_CONCRETAR`, `VENTA_CONCLUIDA`, `CERRADO_DISPUTA` |
| `MessageKind` | `BUYER`, `SELLER`, `STAFF`, `AUTO_REPLY`, `SYSTEM` |
| `OfferDiscountType` / `OfferStatus` | `PERCENTAGE`, `FIXED_AMOUNT` / `ACTIVE`, `EXPIRED`, `SOLD_OUT`, `CANCELLED` |
| `FeaturedTarget` / `PlacementStatus` | `PRODUCT`, `STORE` / `AWAITING_PAYMENT`, `SCHEDULED`, `ACTIVE`, `EXPIRED`, `CANCELLED` |
| `ViewTarget` | `PRODUCT`, `STORE` |
| `SubscriptionTier` | `PARTICULAR`, `SEGUNDA_MANO`, `OFICIAL` |
| `BuyerTier` | `FRECUENTE`, `ACTIVO`, `DESTACADO`, `PREMIUM` |
| `SupportEntityType` (usables) | `ORDER` (disputa), `REVIEW` (reportar reseña), `PAYMENT` (pago de QR vencido; lo crea `/payment-intents/:id/report-payment`) |
| `SupportTicketStatus` | `OPEN`, `IN_PROGRESS`, `RESOLVED`, `CLOSED` |
| Ticket `resolutionAction` | `REFUND_BUYER`, `PARTIAL_REFUND`, `RELEASE_TO_SELLER`, `REMOVE_REVIEW`, `DISMISS`, `DELIVERY_RETRY`, `PAYMENT_CONFIRMED`, `PAYMENT_RECOVERED`, `PAYMENT_REFUNDED`, `PAYMENT_REFUND_FAILED`, `PAYMENT_REJECTED` |
| `DevicePlatform` | `ANDROID`, `IOS`, `WEB` |
| Notificación `type` | `SYSTEM`, `ORDER`, `PAYMENT`, `CHAT` |
