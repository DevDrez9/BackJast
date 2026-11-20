# Ofertas

Ofertas/descuentos temporales sobre productos.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/offers`](#post-offers) | JWT y rol `SELLER` | Crear oferta sobre mi producto |
| `GET` | [`/offers/product/{id}`](#get-offers-product-id) | Público | Oferta activa de un producto |
| `GET` | [`/offers/mine`](#get-offers-mine) | JWT y rol `SELLER` | Listar mis ofertas (todas, cualquier estado) |
| `PATCH` | [`/offers/{id}/cancel`](#patch-offers-id-cancel) | JWT y rol `SELLER` | Cancelar mi oferta |

---

<a id="post-offers"></a>

## `POST /offers`

**Crear oferta sobre mi producto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Una sola oferta ACTIVE por producto. Debe tener `endsAt` y/o `salesLimit`. Vence sola (cron cada minuto) o pasa a SOLD_OUT al llegar a salesLimit. El descuento se aplica automáticamente al crear órdenes.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | ID del producto (propio y ACTIVE) |
| `discountType` | `PERCENTAGE` \| `FIXED_AMOUNT` | sí | Tipo de descuento (porcentaje o monto fijo) |
| `discountValue` | integer | sí | PERCENTAGE: 1–90 (%) · FIXED_AMOUNT: Bs a descontar, menor al precio — mín. 0.01 |
| `endsAt` | string (fecha ISO) | no | Fecha de fin (ISO-8601). Se exige endsAt y/o salesLimit |
| `salesLimit` | integer | no | Límite de unidades vendidas con descuento. Al alcanzarlo la oferta pasa a SOLD_OUT — mín. 1 |

Ejemplo:

```json
{
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "discountType": "PERCENTAGE",
  "discountValue": 15,
  "endsAt": "2026-10-15T23:59:59.000Z",
  "salesLimit": 50
}
```

### Respuesta `201`

Tipo: [OfferEntity](esquemas.md#offerentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "discountType": "PERCENTAGE",
  "discountValue": "15",
  "startsAt": "2026-09-30T14:00:00.000Z",
  "endsAt": "2026-10-15T23:59:59.000Z",
  "salesLimit": 50,
  "unitsSold": 0,
  "status": "ACTIVE",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `La oferta necesita al menos un límite.` · `Producto no válido` · `Producto no activo` · `El descuento porcentual debe estar entre 1% y 90%` · `El descuento fijo debe ser menor al precio del producto` · `Ya existe una oferta activa` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Seller not found`

---

<a id="get-offers-product-id"></a>

## `GET /offers/product/{id}`

**Oferta activa de un producto**

- **Acceso:** público (sin token).

`id` = productId. Si no hay oferta vigente responde 200 con body VACÍO (null). Ojo: `GET /products` y `/products/:id` ya traen la oferta en `offers[0]`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [OfferEntity](esquemas.md#offerentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "discountType": "PERCENTAGE",
  "discountValue": "15",
  "startsAt": "2026-09-30T14:00:00.000Z",
  "endsAt": "2026-10-15T23:59:59.000Z",
  "salesLimit": 50,
  "unitsSold": 0,
  "status": "ACTIVE",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

---

<a id="get-offers-mine"></a>

## `GET /offers/mine`

**Listar mis ofertas (todas, cualquier estado)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

### Respuesta `200`

Tipo: [OfferEntity](esquemas.md#offerentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "discountType": "PERCENTAGE",
    "discountValue": "15",
    "startsAt": "2026-09-30T14:00:00.000Z",
    "endsAt": "2026-10-15T23:59:59.000Z",
    "salesLimit": 50,
    "unitsSold": 0,
    "status": "ACTIVE",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Not Found`

---

<a id="patch-offers-id-cancel"></a>

## `PATCH /offers/{id}/cancel`

**Cancelar mi oferta**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [OfferEntity](esquemas.md#offerentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "discountType": "PERCENTAGE",
  "discountValue": "15",
  "startsAt": "2026-09-30T14:00:00.000Z",
  "endsAt": "2026-10-15T23:59:59.000Z",
  "salesLimit": 50,
  "unitsSold": 0,
  "status": "ACTIVE",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `Solo ofertas activas se pueden cancelar`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Not Found`
