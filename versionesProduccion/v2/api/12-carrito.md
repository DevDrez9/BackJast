# Carrito

Carrito del comprador y checkout.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/cart`](#get-cart) | JWT y rol `BUYER` | Ver mi carrito |
| `POST` | [`/cart/items`](#post-cart-items) | JWT y rol `BUYER` | Agregar producto al carrito |
| `DELETE` | [`/cart/items/{itemId}`](#delete-cart-items-itemid) | JWT y rol `BUYER` | Quitar un ítem del carrito |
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

Si el producto ya está en el carrito, SUMA `quantity` a la cantidad existente; el stock se valida contra el total resultante. El stock real se reserva recién en el checkout.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Id del producto (debe estar ACTIVE) |
| `quantity` | number | sí | Unidades a sumar. Si el producto ya está en el carrito, se SUMA a la cantidad existente — mín. 1 |

Ejemplo:

```json
{
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "quantity": 1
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
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Producto no disponible` · `Stock insuficiente` · `No puedes comprar tu propio producto` · `Perfil no encontrado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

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

<a id="post-cart-checkout"></a>

## `POST /cart/checkout`

**Checkout del carrito: un solo QR con todo (productos + envío)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Todo o nada: valida cada producto, agrupa los ítems por zona de reparto de la tienda (un envío por zona de origen; La Paz y El Alto son la misma zona), calcula el envío (costo fijo de delivery + recargo interciudad si corresponde), reserva stock y genera UN QR por el total (vence en 15 min). Si algo falla no se crea ninguna orden y el error dice qué producto revisar. Los ítems comprados se quitan del carrito.

El front muestra `qrData.qrImageBase64` (o `paymentIntent.qrCodeUrl`) y consulta `GET /orders/:id` hasta ver paymentStatus=HELD_IN_ESCROW. Cada orden queda ligada al chat comprador-tienda del producto.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses). Todo el carrito se paga con un solo QR (productos + envío). |

Ejemplo:

```json
{
  "addressId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `201`

Tipo: [CheckoutResponseDto](esquemas.md#checkoutresponsedto)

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
  ],
  "message": "Checkout exitoso"
}
```

### Errores

- **400**: `El carrito está vacío` · `Perfil no encontrado` · `Dirección de entrega no encontrada` · `La tienda {tienda} aún no configuró su dirección de recojo` · `No hay una tarifa de delivery configurada para esta ciudad` · `No hay envíos disponibles entre estas ciudades` · `Stock insuficiente para "{producto}"` · `Fallo al generar la orden o el código QR. El stock fue liberado.` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
