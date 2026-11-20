# Destacados pagados (tienda)

Compra de días de destacado (QR).

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/featured/credits`](#get-featured-credits) | JWT y rol `SELLER` | Mis premios de destacado (beneficio del plan) y avance |
| `POST` | [`/featured/credits/{id}/redeem`](#post-featured-credits-id-redeem) | JWT y rol `SELLER` | Canjear un premio por días de destacado de un producto |
| `GET` | [`/featured/rates`](#get-featured-rates) | Público | Tarifas diarias de destacado vigentes |
| `GET` | [`/featured/availability`](#get-featured-availability) | Público | Precio y cupos disponibles para un rango |
| `POST` | [`/featured/placements`](#post-featured-placements) | JWT y rol `SELLER` | Comprar días de destacado (genera QR) |
| `GET` | [`/featured/placements/mine`](#get-featured-placements-mine) | JWT y rol `SELLER` | Mis destacados |

---

<a id="get-featured-credits"></a>

## `GET /featured/credits`

**Mis premios de destacado (beneficio del plan) y avance**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Beneficio "1 producto destacado gratis cada N ventas" del plan vigente. `progress` = ventas contadas hacia el próximo premio (una venta cuenta cuando el pago se libera a la tienda). `credits` = premios ganados (AVAILABLE / USED).

### Respuesta `200`

Tipo: [FeaturedCreditsMineDto](esquemas.md#featuredcreditsminedto)

```json
{
  "benefitActive": true,
  "plan": {
    "code": "OFICIAL",
    "name": "Tienda Oficial"
  },
  "progress": {
    "salesCounted": 37,
    "salesTarget": 100,
    "remaining": 63,
    "rewardDays": 7
  },
  "available": 1,
  "credits": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "days": 7,
      "status": "AVAILABLE",
      "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "salesTarget": 100,
      "reason": "SALES_REWARD",
      "usedAt": null,
      "createdAt": "2026-10-14T18:00:00.000Z",
      "updatedAt": "2026-10-14T18:00:00.000Z",
      "placement": {}
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede ver sus premios`

---

<a id="post-featured-credits-id-redeem"></a>

## `POST /featured/credits/{id}/redeem`

**Canjear un premio por días de destacado de un producto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Sin pago. Usa la tarifa de producto del departamento (o nacional) solo para el cupo: si no hay cupo en esas fechas no se puede canjear.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Producto activo de la tienda a destacar |
| `startsAt` | string (fecha ISO) | no | Inicio (por defecto: ahora). Hasta 60 días por adelantado |

Ejemplo:

```json
{
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "startsAt": "2026-10-20T00:00:00-04:00"
}
```

### Respuesta `201`

Tipo: [RedeemCreditResponseDto](esquemas.md#redeemcreditresponsedto)

```json
{
  "placement": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "PRODUCT",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "rateId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "department": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "pricePerDay": "10",
    "days": 7,
    "amount": "70",
    "refundedAmount": "0",
    "startsAt": "2026-09-30T14:00:00.000Z",
    "endsAt": "2026-09-30T14:00:00.000Z",
    "status": "SCHEDULED",
    "expiryNotifiedAt": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "product": {},
    "seller": {},
    "paymentIntent": {},
    "creditId": null,
    "isReward": false
  },
  "message": "Destacado activado por 7 día(s)"
}
```

### Errores

- **400**: `Este premio ya se usó` · `Solo se pueden destacar productos activos` · `No hay cupos de destacado disponibles en esas fechas` · `No hay una tarifa de destacado disponible` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede canjear premios`
- **404**: `Premio no encontrado` · `Producto no encontrado`

---

<a id="get-featured-rates"></a>

## `GET /featured/rates`

**Tarifas diarias de destacado vigentes**

- **Acceso:** público (sin token).

### Respuesta `200`

Tipo: [FeaturedRateEntity](esquemas.md#featuredrateentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "PRODUCT",
    "department": null,
    "pricePerDay": "10",
    "maxSlots": 8,
    "minDays": 1,
    "maxDays": 30,
    "isActive": true,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
  }
]
```

---

<a id="get-featured-availability"></a>

## `GET /featured/availability`

**Precio y cupos disponibles para un rango**

- **Acceso:** público (sin token).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `target` | query | `PRODUCT` \| `STORE` | sí |  |
| `department` | query | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `from` | query | string | no |  |
| `days` | query | integer | sí |  |

### Respuesta `200`

Tipo: [FeaturedAvailabilityDto](esquemas.md#featuredavailabilitydto)

```json
{
  "rateId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "pricePerDay": "10",
  "amount": "70",
  "minDays": 1,
  "maxDays": 30,
  "maxSlots": 8,
  "slotsLeft": 3,
  "available": true,
  "startsAt": "2026-09-30T14:00:00.000Z",
  "endsAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `No hay una tarifa de destacado disponible` · Error de validación de DTO (message: string[])

---

<a id="post-featured-placements"></a>

## `POST /featured/placements`

**Comprar días de destacado (genera QR)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Calcula `pricePerDay × days` con la tarifa del departamento de la tienda (o la nacional) y genera un QR. El destacado se activa cuando la pasarela confirma el pago. El pago va directo a la plataforma (no pasa por escrow).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `target` | `PRODUCT` \| `STORE` | sí | STORE = destacar la tienda; PRODUCT = destacar un producto |
| `productId` | string | no | Obligatorio si target=PRODUCT |
| `startsAt` | string (fecha ISO) | no | Inicio del destacado (por defecto: apenas se confirme el pago) |
| `days` | integer | sí |  |

Ejemplo:

```json
{
  "target": "PRODUCT",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "startsAt": "2026-10-05T00:00:00-04:00",
  "days": 7
}
```

### Respuesta `201`

Tipo: [FeaturedPurchaseResponseDto](esquemas.md#featuredpurchaseresponsedto)

```json
{
  "placement": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "PRODUCT",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "rateId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "department": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "pricePerDay": "10",
    "days": 7,
    "amount": "70",
    "refundedAmount": "0",
    "startsAt": "2026-09-30T14:00:00.000Z",
    "endsAt": "2026-09-30T14:00:00.000Z",
    "status": "SCHEDULED",
    "expiryNotifiedAt": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "product": {},
    "seller": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Tienda Don Pepe",
      "logoUrl": null
    },
    "paymentIntent": {},
    "creditId": null,
    "isReward": false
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
  "qrData": {
    "qrImageBase64": "iVBORw0KGgoAAAANSUhEUgAA...",
    "expirationDate": "2026-09-30T14:15:00.000Z"
  },
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "qrExpiresAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `No hay una tarifa de destacado disponible` · `La duración debe estar entre N y M días` · `La fecha de inicio no puede estar en el pasado` · `No hay cupos de destacado disponibles en esas fechas` · `Solo se pueden destacar productos activos` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede comprar destacados`
- **404**: `Producto no encontrado`

---

<a id="get-featured-placements-mine"></a>

## `GET /featured/placements/mine`

**Mis destacados**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Más recientes primero. Cada destacado trae `department` (de la tarifa), `refundedAmount`, el producto, la tienda y el estado del pago (con el QR mientras está AWAITING_PAYMENT).

### Respuesta `200`

Tipo: [FeaturedPlacementEntity](esquemas.md#featuredplacemententity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "PRODUCT",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "rateId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "department": null,
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "pricePerDay": "10",
    "days": 7,
    "amount": "70",
    "refundedAmount": "0",
    "startsAt": "2026-09-30T14:00:00.000Z",
    "endsAt": "2026-09-30T14:00:00.000Z",
    "status": "SCHEDULED",
    "expiryNotifiedAt": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "product": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Polera oversize",
      "imageUrls": []
    },
    "seller": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Tienda Don Pepe",
      "logoUrl": null
    },
    "paymentIntent": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "status": "PAID",
      "qrCodeUrl": "data:image/png;base64,...",
      "qrExpiresAt": "2026-09-30T14:00:00.000Z",
      "refundedAmount": "0",
      "paidAt": null
    },
    "creditId": null,
    "isReward": false
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
