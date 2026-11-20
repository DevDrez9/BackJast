# Órdenes y pagos

Órdenes, QR de pago, logística, confirmación y disputa.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/orders`](#post-orders) | JWT y rol `BUYER` | Comprar ahora: crear orden + QR de pago (producto + envío) |
| `GET` | [`/orders/my-purchases`](#get-orders-my-purchases) | JWT y rol `BUYER` | Mis compras |
| `GET` | [`/orders/my-sales`](#get-orders-my-sales) | JWT y rol `SELLER` | Mis ventas |
| `GET` | [`/orders/{id}`](#get-orders-id) | JWT (cualquier rol) | Detalle de una orden |
| `POST` | [`/orders/webhook/payment`](#post-orders-webhook-payment) | header `X-Signature` (HMAC), sin JWT | [Server-to-server] Webhook de la pasarela de pagos |
| `PATCH` | [`/orders/{id}/ready`](#patch-orders-id-ready) | JWT y rol `SELLER` o `STORE_MANAGER` | Marcar pedido como listo para que el repartidor lo recoja |
| `GET` | [`/orders/{id}/delivery-code`](#get-orders-id-delivery-code) | JWT y rol `BUYER` | PIN de entrega (comprador) |
| `POST` | [`/orders/{id}/cancel`](#post-orders-id-cancel) | JWT y rol `BUYER` | Cancelar una orden que todavía no pagué |
| `POST` | [`/orders/{id}/confirm-receipt`](#post-orders-id-confirm-receipt) | JWT y rol `BUYER` | Confirmar que recibí el pedido (comprador) |
| `POST` | [`/orders/{id}/dispute`](#post-orders-id-dispute) | JWT y rol `BUYER` | Abrir disputa sobre mi compra |

---

<a id="post-orders"></a>

## `POST /orders`

**Comprar ahora: crear orden + QR de pago (producto + envío)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Compra directa de un producto. Usa el mismo flujo que el carrito: se elige una dirección guardada (`addressId`), se calcula el envío (costo fijo de delivery; si la tienda está en otra zona de reparto —La Paz y El Alto son la misma zona— se suma el recargo interciudad de envío + delivery) y se genera UN QR por el total (vence en 15 min). La orden queda en paymentStatus=AWAITING_QR / deliveryStatus=AWAITING_STORE.

Después: el comprador paga → webhook → HELD_IN_ESCROW y se genera el PIN de entrega (`GET /orders/:id/delivery-code`). La tienda marca el pedido listo, un repartidor lo recoge y lo entrega con el PIN; el pago al vendedor se libera 24 h después.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí |  |
| `quantity` | number | sí |  |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses) donde se entrega el pedido |

Ejemplo:

```json
{
  "productId": "uuid-del-producto",
  "quantity": 2,
  "addressId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `201`

Tipo: [OrderWithQrDto](esquemas.md#orderwithqrdto)

```json
{
  "paymentIntent": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "purpose": "CHECKOUT",
    "itemsAmount": "200",
    "deliveryAmount": "25",
    "totalAmount": "225",
    "status": "AWAITING_PAYMENT",
    "qrCodeUrl": "data:image/png;base64,iVBORw0...",
    "qrExpiresAt": "2026-09-30T14:15:00.000Z"
  },
  "qrData": {
    "qrImageBase64": "iVBORw0KGgoAAAANSUhEUgAA...",
    "expirationDate": "2026-09-30T14:15:00.000Z"
  },
  "shipments": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "status": "AWAITING_STORE",
      "isIntercity": false,
      "originDepartment": "LA_PAZ",
      "originCity": "La Paz",
      "destDepartment": "LA_PAZ",
      "destCity": "La Paz",
      "originZone": "LA_PAZ:la paz el alto",
      "destZone": "LA_PAZ:la paz el alto",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "dropoffAddress": "Av. Arce #123",
      "dropoffReference": "Edificio azul, piso 3",
      "dropoffPhone": "70000000",
      "pickupDeliveryId": null,
      "dropoffDeliveryId": null,
      "carrierName": null,
      "carrierTrackingCode": null,
      "deliveryFee": "15",
      "intercityFee": "0",
      "estimatedDays": 0,
      "codeAttempts": 0,
      "assignedAt": null,
      "pickedUpAt": null,
      "dispatchedAt": null,
      "arrivedAt": null,
      "deliveredAt": null,
      "failedReason": null
    }
  ],
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "totalAmount": "200",
      "quantity": 2,
      "deliveryStatus": "AWAITING_STORE",
      "paymentStatus": "AWAITING_QR",
      "confirmationDeadline": null,
      "readyAt": null,
      "pickedUpAt": null,
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "offerId": null,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null
    }
  ]
}
```

### Errores

- **400**: `Perfil de comprador no encontrado` · `Dirección de entrega no encontrada` · `"{producto}" no está disponible para compra` · `La tienda {tienda} aún no configuró su dirección de recojo` · `La tienda {tienda} superó su límite de ventas para este período` · `No puedes comprar tu propio producto` · `No hay una tarifa de delivery configurada para esta ciudad` · `No hay envíos disponibles entre estas ciudades` · `Stock insuficiente para "{producto}"` · `Fallo al generar la orden o el código QR. El stock fue liberado.` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Producto no encontrado`

---

<a id="get-orders-my-purchases"></a>

## `GET /orders/my-purchases`

**Mis compras**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Órdenes del comprador, más recientes primero (por fecha de creación). Paginación opcional con `page` y `limit`; sin ellos devuelve todas.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `page` | query | number | no |  |
| `limit` | query | number | no |  |

### Respuesta `200`

Tipo: [PurchaseListItemDto](esquemas.md#purchaselistitemdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "totalAmount": "200",
    "quantity": 2,
    "deliveryStatus": "AWAITING_STORE",
    "paymentStatus": "AWAITING_QR",
    "confirmationDeadline": null,
    "readyAt": null,
    "pickedUpAt": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "offerId": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "product": {
      "title": "Samsung Galaxy S23",
      "imageUrls": [
        "http://localhost:3003/uploads/products/uuid.webp"
      ],
      "price": "5500.5"
    },
    "shipment": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "status": "AWAITING_STORE",
      "isIntercity": false,
      "originDepartment": "LA_PAZ",
      "originCity": "La Paz",
      "destDepartment": "LA_PAZ",
      "destCity": "La Paz",
      "originZone": "LA_PAZ:la paz el alto",
      "destZone": "LA_PAZ:la paz el alto",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "dropoffAddress": "Av. Arce #123",
      "dropoffReference": "Edificio azul, piso 3",
      "dropoffPhone": "70000000",
      "pickupDeliveryId": null,
      "dropoffDeliveryId": null,
      "carrierName": null,
      "carrierTrackingCode": null,
      "deliveryFee": "15",
      "intercityFee": "0",
      "estimatedDays": 0,
      "codeAttempts": 0,
      "assignedAt": null,
      "pickedUpAt": null,
      "dispatchedAt": null,
      "arrivedAt": null,
      "deliveredAt": null,
      "failedReason": null
    }
  }
]
```

### Errores

- **400**: `Perfil no encontrado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-orders-my-sales"></a>

## `GET /orders/my-sales`

**Mis ventas**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Órdenes de productos del vendedor, más recientes primero, incluidas las AWAITING_QR aún no pagadas y las REFUNDED (QR vencido o cancelada). Paginación opcional con `page`/`limit`. Para "pedidos por preparar" filtrar en el front paymentStatus=HELD_IN_ESCROW.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `page` | query | number | no |  |
| `limit` | query | number | no |  |

### Respuesta `200`

Tipo: [SaleListItemDto](esquemas.md#salelistitemdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "totalAmount": "200",
    "quantity": 2,
    "deliveryStatus": "AWAITING_STORE",
    "paymentStatus": "AWAITING_QR",
    "confirmationDeadline": null,
    "readyAt": null,
    "pickedUpAt": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "offerId": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "product": {
      "title": "Samsung Galaxy S23",
      "imageUrls": [
        "http://localhost:3003/uploads/products/uuid.webp"
      ]
    },
    "shipment": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "status": "AWAITING_STORE",
      "isIntercity": false,
      "originDepartment": "LA_PAZ",
      "originCity": "La Paz",
      "destDepartment": "LA_PAZ",
      "destCity": "La Paz",
      "originZone": "LA_PAZ:la paz el alto",
      "destZone": "LA_PAZ:la paz el alto",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "dropoffAddress": "Av. Arce #123",
      "dropoffReference": "Edificio azul, piso 3",
      "dropoffPhone": "70000000",
      "pickupDeliveryId": null,
      "dropoffDeliveryId": null,
      "carrierName": null,
      "carrierTrackingCode": null,
      "deliveryFee": "15",
      "intercityFee": "0",
      "estimatedDays": 0,
      "codeAttempts": 0,
      "assignedAt": null,
      "pickedUpAt": null,
      "dispatchedAt": null,
      "arrivedAt": null,
      "deliveredAt": null,
      "failedReason": null
    }
  }
]
```

### Errores

- **400**: `No eres vendedor` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-orders-id"></a>

## `GET /orders/{id}`

**Detalle de una orden**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Accesible por el comprador, la tienda (dueño o encargado) y los repartidores asignados. Sirve para hacer polling del pago (paymentIntent.status) y seguimiento (deliveryStatus, shipment.status, confirmationDeadline). Incluye el envío con sus repartidores. Solo el comprador ve el QR.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [OrderDetailDto](esquemas.md#orderdetaildto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "totalAmount": "200",
  "quantity": 2,
  "deliveryStatus": "AWAITING_STORE",
  "paymentStatus": "AWAITING_QR",
  "confirmationDeadline": null,
  "readyAt": null,
  "pickedUpAt": null,
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "offerId": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "product": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "title": "Samsung Galaxy S23",
    "description": "Teléfono nuevo de 256GB",
    "price": "5500.5",
    "stockAvailable": 10,
    "stockReserved": 0,
    "imageUrls": [
      "http://localhost:3003/uploads/products/uuid.webp"
    ],
    "measurements": {
      "unit": "cm",
      "sizes": {
        "M": {
          "largo": 70,
          "ancho_pecho": 51,
          "hombros": 44,
          "largo_manga": 21
        }
      }
    },
    "publishedAt": "2026-09-30T14:00:00.000Z",
    "viewCount": 120,
    "department": "LA_PAZ",
    "city": "El Alto",
    "status": "ACTIVE",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "seller": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Tienda Don Pepe",
      "logoUrl": null,
      "department": "LA_PAZ",
      "city": "La Paz"
    }
  },
  "buyer": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "user": {}
  },
  "shipment": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "status": "AWAITING_STORE",
    "isIntercity": false,
    "originDepartment": "LA_PAZ",
    "originCity": "La Paz",
    "destDepartment": "LA_PAZ",
    "destCity": "La Paz",
    "originZone": "LA_PAZ:la paz el alto",
    "destZone": "LA_PAZ:la paz el alto",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "dropoffAddress": "Av. Arce #123",
    "dropoffReference": "Edificio azul, piso 3",
    "dropoffPhone": "70000000",
    "pickupDeliveryId": null,
    "dropoffDeliveryId": null,
    "carrierName": null,
    "carrierTrackingCode": null,
    "deliveryFee": "15",
    "intercityFee": "0",
    "estimatedDays": 0,
    "codeAttempts": 0,
    "assignedAt": null,
    "pickedUpAt": null,
    "dispatchedAt": null,
    "arrivedAt": null,
    "deliveredAt": null,
    "failedReason": null
  },
  "paymentIntent": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "purpose": "CHECKOUT",
    "itemsAmount": "200",
    "deliveryAmount": "25",
    "totalAmount": "225",
    "status": "AWAITING_PAYMENT",
    "qrCodeUrl": "data:image/png;base64,iVBORw0...",
    "qrExpiresAt": "2026-09-30T14:15:00.000Z"
  }
}
```

### Errores

- **400**: `No tienes permisos para ver esta orden`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Orden no encontrada`

---

<a id="post-orders-webhook-payment"></a>

## `POST /orders/webhook/payment`

**[Server-to-server] Webhook de la pasarela de pagos**

- **Acceso:** header `X-Signature` (HMAC), sin JWT.
- **Rate limit:** 10 solicitudes / minuto (además del global de 100 req/min por IP).

⚠️ NO lo usa el frontend. Lo llama la pasarela. Requiere header `X-Signature` = HMAC-SHA256 (base64) del body crudo con WEBHOOK_SECRET.

Eventos: `QR_PAYMENT_COMPLETED` + status `EXITO` (orden → HELD_IN_ESCROW, chat → VENTA_CONCLUIDA; o activa un plan de suscripción), `PAYOUT_ACCEPTED` (→ RELEASED_TO_SELLER), `PAYOUT_REJECTED` (→ vuelve a HELD_IN_ESCROW). Idempotente: duplicados o montos que no coinciden se ignoran con 200.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `x-signature` | header | string | sí |  |
| `X-Signature` | header | string | sí | HMAC-SHA256 en base64 del body crudo |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `eventType` | string | sí | QR_PAYMENT_COMPLETED \| PAYOUT_ACCEPTED \| PAYOUT_REJECTED (otros se ignoran) |
| `transactionId` | string | sí | Pago QR: id del PaymentIntent (checkout o destacado) o transactionId de la suscripción. Payout: `payout-{orderId}` |
| `bankReference` | string | sí |  |
| `status` | string | sí | Para QR_PAYMENT_COMPLETED solo se procesa si es "EXITO" |
| `details` | object | no |  |
| `amount` | number | sí | Debe coincidir EXACTAMENTE con totalAmount del PaymentIntent / costo del plan; si no, se ignora |

Ejemplo:

```json
{
  "eventType": "QR_PAYMENT_COMPLETED",
  "transactionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "bankReference": "BNB-REF-0001",
  "status": "EXITO",
  "details": {},
  "amount": 11001
}
```

### Respuesta `200`

Tipo: [WebhookAckDto](esquemas.md#webhookackdto)

```json
{
  "received": true
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Configuración de webhook inválida (Falta WEBHOOK_SECRET en el servidor)` · `Falta la cabecera X-Signature` · `Falta cuerpo crudo para validar firma` · `Firma criptográfica inválida (HMAC Mismatch)`
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="patch-orders-id-ready"></a>

## `PATCH /orders/{id}/ready`

**Marcar pedido como listo para que el repartidor lo recoja**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER` o `STORE_MANAGER`.

Lo hace el dueño de la tienda o un encargado con `canPrepareOrders`. Requiere paymentStatus=HELD_IN_ESCROW. AWAITING_STORE → READY_FOR_PICKUP. Cuando todas las órdenes del envío están listas, el envío entra al pool de repartidores.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

```json
{
  "message": "Orden lista. El envío ya está disponible para los repartidores.",
  "shipmentReadyForPickup": true
}
```

### Errores

- **400**: `La orden no está pagada o está en disputa` · `La orden ya fue marcada como lista`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No tienes permisos sobre esta orden` · `No tienes permiso para preparar pedidos`
- **404**: `Orden no encontrada`

---

<a id="get-orders-id-delivery-code"></a>

## `GET /orders/{id}/delivery-code`

**PIN de entrega (comprador)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

PIN de 6 dígitos que el comprador le dicta al repartidor al recibir. Un PIN por envío. Disponible desde que se confirma el pago.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

```json
{
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "482913",
  "status": "IN_TRANSIT"
}
```

### Errores

- **400**: `El PIN se genera cuando se confirma el pago`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No tienes permisos`
- **404**: `Orden no encontrada`

---

<a id="post-orders-id-cancel"></a>

## `POST /orders/{id}/cancel`

**Cancelar una orden que todavía no pagué**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Solo con paymentStatus=AWAITING_QR. Como el QR es único por checkout, se cancelan TODAS las órdenes de ese pago (REFUNDED, sin cobro) y el stock vuelve a estar disponible. Si de todos modos llega un pago, el backend lo devuelve automáticamente.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [OrderTicketEntity](esquemas.md#orderticketentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "totalAmount": "200",
    "quantity": 2,
    "deliveryStatus": "AWAITING_STORE",
    "paymentStatus": "AWAITING_QR",
    "confirmationDeadline": null,
    "readyAt": null,
    "pickedUpAt": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "offerId": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null
  }
]
```

### Errores

- **400**: `No tienes permisos` · `Solo se pueden cancelar órdenes que aún no fueron pagadas`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Orden no encontrada`

---

<a id="post-orders-id-confirm-receipt"></a>

## `POST /orders/{id}/confirm-receipt`

**Confirmar que recibí el pedido (comprador)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Solo cuando deliveryStatus=DELIVERED y el pago sigue HELD_IN_ESCROW. Adelanta confirmationDeadline para que el próximo cron (cada hora) inicie el payout al vendedor (si no, se libera solo 24 h después de la entrega). Después de liberado (RELEASED_TO_SELLER) el comprador puede dejar reseña.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [OrderTicketEntity](esquemas.md#orderticketentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "totalAmount": "200",
  "quantity": 2,
  "deliveryStatus": "AWAITING_STORE",
  "paymentStatus": "AWAITING_QR",
  "confirmationDeadline": null,
  "readyAt": null,
  "pickedUpAt": null,
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "offerId": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `No tienes permisos` · `La orden no está en estado retenido (escrow)` · `No puedes confirmar recepción si la orden no ha sido entregada`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Orden no encontrada`

---

<a id="post-orders-id-dispute"></a>

## `POST /orders/{id}/dispute`

**Abrir disputa sobre mi compra**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Solo con el pago HELD_IN_ESCROW (antes de que se libere). Congela los fondos (paymentStatus=DISPUTED) y crea un SupportTicket que resuelve un ADMIN (reembolso total/parcial o liberar al vendedor). Equivale a `POST /support` con entityType=ORDER.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí | Motivo de la disputa (se le quitan etiquetas HTML) — largo máx. 1000 |

Ejemplo:

```json
{
  "reason": "El producto nunca llegó"
}
```

### Respuesta `201`

Tipo: [DisputeResponseDto](esquemas.md#disputeresponsedto)

```json
{
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "status": "DISPUTED",
  "ticketId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Errores

- **400**: `Ya hay una disputa abierta para esta orden` · `Solo el comprador puede disputar esta orden mediante este canal` · `Solo puedes disputar una orden cuyo pago esté retenido (HELD_IN_ESCROW)` · `La orden ya no está retenida en escrow o cambió concurrentemente` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Orden no encontrada`
