# Carrito

Carrito del comprador y checkout.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/cart`](#get-cart) | JWT y rol `BUYER` | Ver mi carrito |
| `POST` | [`/cart/items`](#post-cart-items) | JWT y rol `BUYER` | Agregar producto al carrito |
| `PATCH` | [`/cart/items/{itemId}`](#patch-cart-items-itemid) | JWT y rol `BUYER` | Cambiar la cantidad de un ítem del carrito |
| `DELETE` | [`/cart/items/{itemId}`](#delete-cart-items-itemid) | JWT y rol `BUYER` | Quitar un ítem del carrito |
| `POST` | [`/cart/quote`](#post-cart-quote) | JWT y rol `BUYER` | Cotizar el carrito (productos + envío) antes de generar el QR |
| `POST` | [`/cart/checkout`](#post-cart-checkout) | JWT y rol `BUYER` | Checkout del carrito: un solo QR con todo (productos + envío) |

---

<a id="get-cart"></a>

## `GET /cart`

**Ver mi carrito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Si el comprador no tiene carrito se crea vacío. Cada ítem trae el producto y los datos públicos de su vendedor (con el límite de ventas del plan).

### Respuesta `200`

Tipo: [CartDetailDto](esquemas.md#cartdetaildto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "items": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "cartId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "size": "M",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "product": {}
    }
  ],
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Perfil no encontrado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-cart-items"></a>

## `POST /cart/items`

**Agregar producto al carrito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Si el producto (en la misma talla) ya está en el carrito, SUMA `quantity` a la cantidad existente; el stock se valida contra el total de ese producto en el carrito (todas sus tallas). Para cambiar la cantidad usar `PATCH /cart/items/:itemId`. Los productos con tallas (`measurements.sizes`) exigen `size`. El stock real se reserva recién en el checkout.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Id del producto (debe estar ACTIVE) |
| `quantity` | integer | sí | Unidades a sumar. Si el producto ya está en el carrito, se SUMA a la cantidad existente — mín. 1 |
| `size` | string | no | Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`); prohibida si no tiene. El mismo producto en otra talla es otro ítem del carrito. El stock es único por producto (suma todas las tallas) |

Ejemplo:

```json
{
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "quantity": 1,
  "size": "M"
}
```

### Respuesta `201`

Tipo: [CartItemEntity](esquemas.md#cartitementity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "cartId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "quantity": 1,
  "size": "M",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Producto no disponible` · `Stock insuficiente` · `No puedes comprar tu propio producto` · `Perfil no encontrado` · `Elige una talla para "{producto}" ({tallas})` · `La talla {talla} no existe para "{producto}" ({tallas})` · `"{producto}" no se vende por talla` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-cart-items-itemid"></a>

## `PATCH /cart/items/{itemId}`

**Cambiar la cantidad de un ítem del carrito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

`itemId` = CartItem.id. Reemplaza la cantidad (no suma). El stock se valida contra el total del producto en el carrito.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `itemId` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `quantity` | integer | sí | Nueva cantidad del ítem (reemplaza la anterior) — mín. 1, máx. 1000 |

Ejemplo:

```json
{
  "quantity": 2
}
```

### Respuesta `200`

Tipo: [CartItemEntity](esquemas.md#cartitementity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "cartId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "quantity": 1,
  "size": "M",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Producto no disponible` · `Stock insuficiente` · `Perfil no encontrado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Item no encontrado en el carrito`

---

<a id="delete-cart-items-itemid"></a>

## `DELETE /cart/items/{itemId}`

**Quitar un ítem del carrito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

`itemId` = CartItem.id (no el productId). Devuelve el ítem eliminado.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `itemId` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [CartItemEntity](esquemas.md#cartitementity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "cartId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "quantity": 1,
  "size": "M",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Perfil no encontrado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Item no encontrado en el carrito`

---

<a id="post-cart-quote"></a>

## `POST /cart/quote`

**Cotizar el carrito (productos + envío) antes de generar el QR**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Misma lógica de precios y envíos que `POST /cart/checkout` pero sin reservar stock ni generar QR. No falla por producto: lo que no se puede comprar (sin stock, tienda sin recojo, sin tarifa de envío, talla inválida, límite de ventas) va en `errors` y el resto se cotiza igual. `canCheckout=true` cuando no hay errores. Un envío por zona de reparto de origen.

**Delivery prioritario:** `deliveryOptions` trae siempre las dos opciones (`STANDARD` y `PRIORITY`) con su `deliveryAmount` y `totalAmount` para mostrar el selector; `PRIORITY.available=false` + `reason` si no aplica (envío interciudad o ciudad sin tarifa prioritaria). Con `deliveryType=PRIORITY` los montos y `shipments` salen con la tarifa prioritaria; si no está disponible, salen con la normal, `deliveryError` explica por qué y `canCheckout=false`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `receptionFrom` | object | no | Horario en que el comprador puede recibir (hora de Bolivia, HH:mm). Si no se envía se usa el de la dirección. El delivery estándar se reparte en la tarde (por defecto 14:00–19:00): el horario debe coincidir al menos 1 h. Enviar ambos null = cualquier hora. — puede ser `null` |
| `receptionTo` | object | no | puede ser `null` |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses). Todo el carrito se paga con un solo QR (productos + envío). |
| `deliveryType` | `STANDARD` \| `PRIORITY` | no | Tipo de delivery para todos los envíos del checkout. `STANDARD` (por defecto) o `PRIORITY`: tarifa propia más alta, solo para envíos dentro de la misma ciudad/zona de reparto y en ciudades donde el admin la configuró. Los repartidores ven los prioritarios primero. Usar `deliveryOptions` de la cotización para mostrar ambos precios. — por defecto `"STANDARD"` |

Ejemplo:

```json
{
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "addressId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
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

- **400**: `Perfil no encontrado` · `Perfil de comprador no encontrado` · `Dirección de entrega no encontrada` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-cart-checkout"></a>

## `POST /cart/checkout`

**Checkout del carrito: un solo QR con todo (productos + envío)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Todo o nada: valida cada producto, agrupa los ítems por zona de reparto de la tienda (un envío por zona de origen; La Paz y El Alto son la misma zona), calcula el envío (costo fijo de delivery + recargo interciudad si corresponde), reserva stock y genera UN QR por el total (vence en 15 min). Con `deliveryType=PRIORITY` todos los envíos usan la tarifa prioritaria (solo envíos locales) y quedan con `shipments[].deliveryType=PRIORITY`. Si algo falla no se crea ninguna orden y el error dice qué producto revisar. Los ítems comprados se quitan del carrito.

El front muestra `qrData.qrImageBase64` (o `paymentIntent.qrCodeUrl`) y consulta `GET /orders/:id` hasta ver paymentStatus=HELD_IN_ESCROW. Cada orden queda ligada al chat comprador-tienda del producto.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `receptionFrom` | object | no | Horario en que el comprador puede recibir (hora de Bolivia, HH:mm). Si no se envía se usa el de la dirección. El delivery estándar se reparte en la tarde (por defecto 14:00–19:00): el horario debe coincidir al menos 1 h. Enviar ambos null = cualquier hora. — puede ser `null` |
| `receptionTo` | object | no | puede ser `null` |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses). Todo el carrito se paga con un solo QR (productos + envío). |
| `deliveryType` | `STANDARD` \| `PRIORITY` | no | Tipo de delivery para todos los envíos del checkout. `STANDARD` (por defecto) o `PRIORITY`: tarifa propia más alta, solo para envíos dentro de la misma ciudad/zona de reparto y en ciudades donde el admin la configuró. Los repartidores ven los prioritarios primero. Usar `deliveryOptions` de la cotización para mostrar ambos precios. — por defecto `"STANDARD"` |

Ejemplo:

```json
{
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "addressId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "deliveryType": "STANDARD"
}
```

### Respuesta `201`

Tipo: [CheckoutResponseDto](esquemas.md#checkoutresponsedto)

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
  ],
  "message": "Checkout exitoso"
}
```

### Errores

- **400**: `El carrito está vacío` · `Perfil no encontrado` · `Dirección de entrega no encontrada` · `La tienda {tienda} aún no configuró su ubicación de recojo (zona y pin en el mapa)` · `Actualiza esta dirección: elige tu zona y marca tu ubicación en el mapa` · `La zona de tu dirección ya no está disponible: elige otra zona` · `Tu horario de recepción (HH:mm–HH:mm) no coincide con el reparto de la tarde (14:00–19:00). Cámbialo o elige delivery prioritario` · `No hay una tarifa de delivery configurada para esta ciudad` · `No hay envíos disponibles entre estas ciudades` · `El delivery prioritario no está disponible en esta ciudad` · `El delivery prioritario solo está disponible para envíos dentro de la misma ciudad` · `Stock insuficiente para "{producto}"` · `Fallo al generar la orden o el código QR. El stock fue liberado.` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
