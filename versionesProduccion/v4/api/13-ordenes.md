# Órdenes y pagos

Órdenes, QR de pago, logística, confirmación y disputa.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/orders`](#post-orders) | JWT y rol `BUYER` | Comprar ahora: crear orden + QR de pago (producto + envío) |
| `POST` | [`/orders/quote`](#post-orders-quote) | JWT y rol `BUYER` | Cotizar "comprar ahora" (producto + envío) antes de generar el QR |
| `GET` | [`/orders/my-purchases`](#get-orders-my-purchases) | JWT y rol `BUYER` | Mis compras |
| `GET` | [`/orders/my-sales`](#get-orders-my-sales) | JWT y rol `SELLER` o `STORE_MANAGER` | Mis ventas |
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

Con `deliveryType=PRIORITY` se cobra la tarifa de delivery prioritario (solo envíos locales, ciudades con tarifa prioritaria) y el envío sale primero para los repartidores.

Después: el comprador paga → webhook → HELD_IN_ESCROW y se genera el PIN de entrega (`GET /orders/:id/delivery-code`). La tienda marca el pedido listo, un repartidor lo recoge y lo entrega con el PIN; el pago al vendedor se libera 24 h después.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `receptionFrom` | object | no | Horario en que el comprador puede recibir (hora de Bolivia, HH:mm). Si no se envía se usa el de la dirección. El delivery estándar se reparte en la tarde (por defecto 14:00–19:00): el horario debe coincidir al menos 1 h. Enviar ambos null = cualquier hora. — puede ser `null` |
| `receptionTo` | object | no | puede ser `null` |
| `productId` | string | sí |  |
| `quantity` | integer | sí |  |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses) donde se entrega el pedido |
| `size` | string | no | Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`) |
| `deliveryType` | `STANDARD` \| `PRIORITY` | no | Tipo de delivery para todos los envíos del checkout. `STANDARD` (por defecto) o `PRIORITY`: tarifa propia más alta, solo para envíos dentro de la misma ciudad/zona de reparto y en ciudades donde el admin la configuró. Los repartidores ven los prioritarios primero. Usar `deliveryOptions` de la cotización para mostrar ambos precios. — por defecto `"STANDARD"` |

Ejemplo:

```json
{
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "productId": "uuid-del-producto",
  "quantity": 2,
  "addressId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "size": "M",
  "deliveryType": "STANDARD"
}
```

### Respuesta `201`

Tipo: [OrderWithQrDto](esquemas.md#orderwithqrdto)

```json
{
  "paymentIntent": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "purpose": "CHECKOUT",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": null,
    "itemsAmount": "200",
    "deliveryAmount": "25",
    "serviceFeeAmount": "2",
    "totalAmount": "227",
    "refundedAmount": "0",
    "status": "AWAITING_PAYMENT",
    "qrCodeUrl": "data:image/png;base64,iVBORw0...",
    "qrExpiresAt": "2026-09-30T14:15:00.000Z",
    "paidAt": null,
    "subscriptionId": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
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
      "deliveryType": "STANDARD",
      "originDepartment": "LA_PAZ",
      "originCity": "La Paz",
      "destDepartment": "LA_PAZ",
      "destCity": "La Paz",
      "originZone": "LA_PAZ:la paz el alto",
      "destZone": "LA_PAZ:la paz el alto",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "dropoffZoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "dropoffZone": {},
      "receptionFrom": "15:00",
      "receptionTo": "18:00",
      "dropoffReference": "Edificio azul, piso 3",
      "dropoffLat": "-16.510300",
      "dropoffLng": "-68.126700",
      "dropoffPhone": "70000000",
      "pickupDeliveryId": null,
      "dropoffDeliveryId": null,
      "pickupRider": {},
      "dropoffRider": {},
      "carrierName": null,
      "carrierTrackingCode": null,
      "carrierReceiptUrl": null,
      "deliveryFee": "15",
      "intercityFee": "0",
      "estimatedDays": 0,
      "originWarehouseId": null,
      "destWarehouseId": null,
      "estimatedDispatchDate": null,
      "codeAttempts": 0,
      "assignedAt": null,
      "pickedUpAt": null,
      "dispatchedAt": null,
      "arrivedAt": null,
      "deliveredAt": null,
      "failedReason": null,
      "proofPhotoUrl": null,
      "deliveryFeeRefunded": false,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "totalAmount": "200",
      "quantity": 2,
      "size": "M",
      "commissionPercentage": "5",
      "deliveryStatus": "AWAITING_STORE",
      "paymentStatus": "AWAITING_QR",
      "confirmationDeadline": null,
      "readyAt": null,
      "readyById": null,
      "pickedUpAt": null,
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "offerId": null,
      "serviceFeeAmount": "1",
      "warehouseId": null,
      "shelfCode": "LPZ-SOP-1A2B3C",
      "receivedAtWarehouseAt": null,
      "pickupStopId": null,
      "labelVersion": 1,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null
    }
  ]
}
```

### Errores

- **400**: `Perfil de comprador no encontrado` · `Dirección de entrega no encontrada` · `"{producto}" no está disponible para compra` · `La tienda {tienda} aún no configuró su ubicación de recojo (zona y pin en el mapa)` · `Actualiza esta dirección: elige tu zona y marca tu ubicación en el mapa` · `La zona de tu dirección ya no está disponible: elige otra zona` · `Tu horario de recepción (HH:mm–HH:mm) no coincide con el reparto de la tarde (14:00–19:00). Cámbialo o elige delivery prioritario` · `La tienda {tienda} superó su límite de ventas para este período` · `No puedes comprar tu propio producto` · `No hay una tarifa de delivery configurada para esta ciudad` · `No hay envíos disponibles entre estas ciudades` · `El delivery prioritario no está disponible en esta ciudad` · `El delivery prioritario solo está disponible para envíos dentro de la misma ciudad` · `Stock insuficiente para "{producto}"` · `Fallo al generar la orden o el código QR. El stock fue liberado.` · `Elige una talla para "{producto}" ({tallas})` · `La talla {talla} no existe para "{producto}" ({tallas})` · `"{producto}" no se vende por talla` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Producto no encontrado`

---

<a id="post-orders-quote"></a>

## `POST /orders/quote`

**Cotizar "comprar ahora" (producto + envío) antes de generar el QR**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Mismo cálculo que `POST /orders` sin reservar stock ni generar QR. Si el producto no se puede comprar (sin stock, tienda sin recojo, sin tarifa de envío, talla inválida…) el motivo va en `errors` y `canCheckout=false`. `deliveryOptions` trae el total con delivery normal y con prioritario (o `available=false` + `reason`); con `deliveryType=PRIORITY` no disponible, `deliveryError` explica el motivo y `canCheckout=false`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `receptionFrom` | object | no | Horario en que el comprador puede recibir (hora de Bolivia, HH:mm). Si no se envía se usa el de la dirección. El delivery estándar se reparte en la tarde (por defecto 14:00–19:00): el horario debe coincidir al menos 1 h. Enviar ambos null = cualquier hora. — puede ser `null` |
| `receptionTo` | object | no | puede ser `null` |
| `productId` | string | sí |  |
| `quantity` | integer | sí |  |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses) donde se entrega el pedido |
| `size` | string | no | Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`) |
| `deliveryType` | `STANDARD` \| `PRIORITY` | no | Tipo de delivery para todos los envíos del checkout. `STANDARD` (por defecto) o `PRIORITY`: tarifa propia más alta, solo para envíos dentro de la misma ciudad/zona de reparto y en ciudades donde el admin la configuró. Los repartidores ven los prioritarios primero. Usar `deliveryOptions` de la cotización para mostrar ambos precios. — por defecto `"STANDARD"` |

Ejemplo:

```json
{
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "productId": "uuid-del-producto",
  "quantity": 2,
  "addressId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "size": "M",
  "deliveryType": "STANDARD"
}
```

### Respuesta `200`

Tipo: [CheckoutQuoteResponseDto](esquemas.md#checkoutquoteresponsedto)

```json
{
  "currency": "BOB",
  "deliveryType": "STANDARD",
  "deliveryError": null,
  "deliveryOptions": [
    {
      "type": "PRIORITY",
      "available": true,
      "reason": null,
      "deliveryAmount": "25",
      "totalAmount": "225"
    }
  ],
  "itemsAmount": "200",
  "deliveryAmount": "50",
  "serviceFeeAmount": "2",
  "serviceFeePerProduct": 1,
  "totalAmount": "252",
  "dropoffZone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "reception": {
    "from": "15:00",
    "to": "18:00"
  },
  "shipments": [
    {
      "deliveryType": "STANDARD",
      "originDepartment": "LA_PAZ",
      "originCity": "La Paz",
      "originZone": "LA_PAZ:la paz el alto",
      "destDepartment": "SANTA_CRUZ",
      "destCity": "Santa Cruz de la Sierra",
      "isIntercity": true,
      "deliveryFee": "15",
      "intercityFee": "35",
      "totalFee": "50",
      "estimatedDays": 2,
      "estimatedDispatchDate": "2026-10-15",
      "estimatedDeliveryDate": "2026-10-15",
      "deliveryWindow": {},
      "estimatedTravelMinutes": 18,
      "warehouseId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "sellerIds": [
        "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
      ],
      "productIds": [
        "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
      ]
    }
  ],
  "items": [
    {
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Tienda Don Pepe",
      "title": "Polera oversize",
      "imageUrl": "http://localhost:3003/uploads/products/a.webp",
      "size": "M",
      "quantity": 2,
      "unitPrice": "100",
      "lineTotal": "200",
      "serviceFee": "1",
      "offerId": null
    }
  ],
  "errors": [
    {
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "size": null,
      "message": "La tienda Tienda Don Pepe aún no configuró su ubicación de recojo (zona y pin en el mapa)"
    }
  ],
  "canCheckout": true
}
```

### Errores

- **400**: `Perfil de comprador no encontrado` · `Dirección de entrega no encontrada` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-orders-my-purchases"></a>

## `GET /orders/my-purchases`

**Mis compras**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Órdenes del comprador, más recientes primero. Paginado: `{ data, total, page, limit }` (page 1 y 20 por página por defecto, máx. 100). Cada orden trae el producto con su tienda (`product.seller`), el envío con sus repartidores, el resumen del QR y la reseña si ya la dejó. Para agrupar por checkout usar `paymentIntentId` (o `GET /payment-intents/:id`).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [PurchaseListResponseDto](esquemas.md#purchaselistresponsedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "totalAmount": "200",
      "quantity": 2,
      "size": "M",
      "commissionPercentage": "5",
      "deliveryStatus": "AWAITING_STORE",
      "paymentStatus": "AWAITING_QR",
      "confirmationDeadline": null,
      "readyAt": null,
      "readyById": null,
      "pickedUpAt": null,
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "offerId": null,
      "serviceFeeAmount": "1",
      "warehouseId": null,
      "shelfCode": "LPZ-SOP-1A2B3C",
      "receivedAtWarehouseAt": null,
      "pickupStopId": null,
      "labelVersion": 1,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null,
      "product": {},
      "shipment": {},
      "paymentIntent": {},
      "review": {}
    }
  ],
  "total": 42,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: `Perfil no encontrado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-orders-my-sales"></a>

## `GET /orders/my-sales`

**Mis ventas**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER` o `STORE_MANAGER`.

Órdenes de productos del vendedor, más recientes primero, incluidas las AWAITING_QR aún no pagadas y las REFUNDED (QR vencido o cancelada). Paginado: `{ data, total, page, limit }` (page 1 y 20 por página por defecto). Cada orden trae `buyer.displayName`, la talla, quién la preparó (`readyBy`), `commissionPercentage` aplicada y `netAmount` (lo que recibe la tienda tras la comisión). Para "pedidos por preparar" filtrar en el front paymentStatus=HELD_IN_ESCROW.

`shipment.deliveryType` = `PRIORITY` marca los pedidos con delivery prioritario (prepararlos primero); `?deliveryType=PRIORITY` filtra solo esos.

**Solo para el DUEÑO** (los encargados no los reciben): `unitCost` y `costAmount` (valor de compra copiado del producto al vender; `null` si el producto no tenía costo cargado) y `profit` = `netAmount` − `costAmount` (ganancia real; `null` sin costo).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |
| `deliveryType` | query | `STANDARD` \| `PRIORITY` | no | Solo ventas con este tipo de delivery (p. ej. `PRIORITY` para atender primero los prioritarios) |

### Respuesta `200`

Tipo: [SalesListResponseDto](esquemas.md#saleslistresponsedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "totalAmount": "200",
      "quantity": 2,
      "size": "M",
      "commissionPercentage": "5",
      "deliveryStatus": "AWAITING_STORE",
      "paymentStatus": "AWAITING_QR",
      "confirmationDeadline": null,
      "readyAt": null,
      "readyById": null,
      "pickedUpAt": null,
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "offerId": null,
      "serviceFeeAmount": "1",
      "warehouseId": null,
      "shelfCode": "LPZ-SOP-1A2B3C",
      "receivedAtWarehouseAt": null,
      "pickupStopId": null,
      "labelVersion": 1,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null,
      "product": {},
      "buyer": {},
      "readyBy": {},
      "netAmount": "190",
      "unitCost": "60",
      "costAmount": "120",
      "profit": "70",
      "shipment": {}
    }
  ],
  "total": 42,
  "page": 1,
  "limit": 20
}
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

Accesible por el comprador, la tienda (dueño o encargado) y los repartidores asignados. Sirve para hacer polling del pago (paymentIntent.status) y seguimiento (deliveryStatus, shipment.status, confirmationDeadline). Incluye el envío con sus repartidores (`shipment.pickupRider` / `shipment.dropoffRider` = `{ id, displayName, phone, vehicleType, licensePlate }`). Solo el comprador ve el QR. En lugar de polling se pueden escuchar los eventos Socket.IO `paymentConfirmed` y `shipmentUpdated`.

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
  "size": "M",
  "commissionPercentage": "5",
  "deliveryStatus": "AWAITING_STORE",
  "paymentStatus": "AWAITING_QR",
  "confirmationDeadline": null,
  "readyAt": null,
  "readyById": null,
  "pickedUpAt": null,
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "offerId": null,
  "serviceFeeAmount": "1",
  "warehouseId": null,
  "shelfCode": "LPZ-SOP-1A2B3C",
  "receivedAtWarehouseAt": null,
  "pickupStopId": null,
  "labelVersion": 1,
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
    "deliveryType": "STANDARD",
    "originDepartment": "LA_PAZ",
    "originCity": "La Paz",
    "destDepartment": "LA_PAZ",
    "destCity": "La Paz",
    "originZone": "LA_PAZ:la paz el alto",
    "destZone": "LA_PAZ:la paz el alto",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "dropoffZoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "dropoffZone": {},
    "receptionFrom": "15:00",
    "receptionTo": "18:00",
    "dropoffReference": "Edificio azul, piso 3",
    "dropoffLat": "-16.510300",
    "dropoffLng": "-68.126700",
    "dropoffPhone": "70000000",
    "pickupDeliveryId": null,
    "dropoffDeliveryId": null,
    "pickupRider": {},
    "dropoffRider": {},
    "carrierName": null,
    "carrierTrackingCode": null,
    "carrierReceiptUrl": null,
    "deliveryFee": "15",
    "intercityFee": "0",
    "estimatedDays": 0,
    "originWarehouseId": null,
    "destWarehouseId": null,
    "estimatedDispatchDate": null,
    "codeAttempts": 0,
    "assignedAt": null,
    "pickedUpAt": null,
    "dispatchedAt": null,
    "arrivedAt": null,
    "deliveredAt": null,
    "failedReason": null,
    "proofPhotoUrl": null,
    "deliveryFeeRefunded": false,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
  },
  "paymentIntent": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "purpose": "CHECKOUT",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": null,
    "itemsAmount": "200",
    "deliveryAmount": "25",
    "serviceFeeAmount": "2",
    "totalAmount": "227",
    "refundedAmount": "0",
    "status": "AWAITING_PAYMENT",
    "qrCodeUrl": "data:image/png;base64,iVBORw0...",
    "qrExpiresAt": "2026-09-30T14:15:00.000Z",
    "paidAt": null,
    "subscriptionId": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
  },
  "readyBy": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Lucía Quispe"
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
| `x-signature` | header | string | sí | HMAC-SHA256 en base64 del body crudo (los headers HTTP no distinguen mayúsculas) |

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

Tipo: [MarkReadyResponseDto](esquemas.md#markreadyresponsedto)

```json
{
  "message": "Orden lista. El envío ya está disponible para los repartidores.",
  "order": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "totalAmount": "200",
    "quantity": 2,
    "size": "M",
    "commissionPercentage": "5",
    "deliveryStatus": "AWAITING_STORE",
    "paymentStatus": "AWAITING_QR",
    "confirmationDeadline": null,
    "readyAt": null,
    "readyById": null,
    "pickedUpAt": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "offerId": null,
    "serviceFeeAmount": "1",
    "warehouseId": null,
    "shelfCode": "LPZ-SOP-1A2B3C",
    "receivedAtWarehouseAt": null,
    "pickupStopId": null,
    "labelVersion": 1,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null
  },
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

Tipo: [DeliveryCodeDto](esquemas.md#deliverycodedto)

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
    "size": "M",
    "commissionPercentage": "5",
    "deliveryStatus": "AWAITING_STORE",
    "paymentStatus": "AWAITING_QR",
    "confirmationDeadline": null,
    "readyAt": null,
    "readyById": null,
    "pickedUpAt": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "offerId": null,
    "serviceFeeAmount": "1",
    "warehouseId": null,
    "shelfCode": "LPZ-SOP-1A2B3C",
    "receivedAtWarehouseAt": null,
    "pickupStopId": null,
    "labelVersion": 1,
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

Solo cuando deliveryStatus=DELIVERED y el pago sigue HELD_IN_ESCROW. Adelanta confirmationDeadline para que el próximo cron (cada 10 min) inicie el payout al vendedor (si no, se libera solo 24 h después de la entrega). Después de liberado (RELEASED_TO_SELLER) el comprador puede dejar reseña.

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
  "size": "M",
  "commissionPercentage": "5",
  "deliveryStatus": "AWAITING_STORE",
  "paymentStatus": "AWAITING_QR",
  "confirmationDeadline": null,
  "readyAt": null,
  "readyById": null,
  "pickedUpAt": null,
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "offerId": null,
  "serviceFeeAmount": "1",
  "warehouseId": null,
  "shelfCode": "LPZ-SOP-1A2B3C",
  "receivedAtWarehouseAt": null,
  "pickupStopId": null,
  "labelVersion": 1,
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
