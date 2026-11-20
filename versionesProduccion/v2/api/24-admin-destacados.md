# Admin: destacados

Tarifas, cupos, cancelaciones e ingresos de destacados.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/featured/rates`](#get-admin-featured-rates) | JWT y rol `ADMIN` | Todas las tarifas de destacado |
| `POST` | [`/admin/featured/rates`](#post-admin-featured-rates) | JWT y rol `ADMIN` | Crear o actualizar tarifa diaria de destacado |
| `DELETE` | [`/admin/featured/rates/{id}`](#delete-admin-featured-rates-id) | JWT y rol `ADMIN` | Eliminar (o desactivar si tiene compras) una tarifa |
| `GET` | [`/admin/featured/placements`](#get-admin-featured-placements) | JWT y rol `ADMIN` | Listar destacados comprados |
| `PATCH` | [`/admin/featured/placements/{id}/cancel`](#patch-admin-featured-placements-id-cancel) | JWT y rol `ADMIN` | Cancelar destacado (reembolso prorrateado opcional) |
| `GET` | [`/admin/featured/revenue`](#get-admin-featured-revenue) | JWT y rol `ADMIN` | Ingresos por destacados por día |

---

<a id="get-admin-featured-rates"></a>

## `GET /admin/featured/rates`

**Todas las tarifas de destacado**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Respuesta `200`

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "PRODUCT",
    "department": null,
    "pricePerDay": "10",
    "maxSlots": 12,
    "minDays": 1,
    "maxDays": 30,
    "isActive": true,
    "createdAt": "2026-10-02T15:00:00.000Z",
    "updatedAt": "2026-10-02T15:00:00.000Z"
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-featured-rates"></a>

## `POST /admin/featured/rates`

**Crear o actualizar tarifa diaria de destacado**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Una tarifa por (target, department). Sin department = nacional. Cambiar el precio no afecta compras ya hechas.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `target` | `PRODUCT` \| `STORE` | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Vacío = tarifa para todo el país |
| `pricePerDay` | number | sí | Precio por día en Bs |
| `maxSlots` | object | no | Cupos simultáneos (vacío = sin límite) |
| `minDays` | number | no | por defecto `1` |
| `maxDays` | number | no | por defecto `30` |
| `isActive` | boolean | no | por defecto `true` |

Ejemplo:

```json
{
  "target": "PRODUCT",
  "department": "LA_PAZ",
  "pricePerDay": 10,
  "maxSlots": 8,
  "minDays": 0,
  "maxDays": 0,
  "isActive": true
}
```

### Respuesta `201`

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "target": "PRODUCT",
  "department": null,
  "pricePerDay": "10",
  "maxSlots": 12,
  "minDays": 1,
  "maxDays": 30,
  "isActive": true,
  "createdAt": "2026-10-02T15:00:00.000Z",
  "updatedAt": "2026-10-02T15:00:00.000Z"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="delete-admin-featured-rates-id"></a>

## `DELETE /admin/featured/rates/{id}`

**Eliminar (o desactivar si tiene compras) una tarifa**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

```json
{
  "message": "Tarifa eliminada"
}
```

Si la tarifa ya tiene compras se desactiva en lugar de borrarse: `{ "message": "La tarifa tiene compras asociadas: se desactivó en lugar de borrarse" }`.

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-admin-featured-placements"></a>

## `GET /admin/featured/placements`

**Listar destacados comprados**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `AWAITING_PAYMENT` \| `SCHEDULED` \| `ACTIVE` \| `EXPIRED` \| `CANCELLED` | no |  |
| `target` | query | `PRODUCT` \| `STORE` | no |  |

### Respuesta `200`

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "PRODUCT",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "rateId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "pricePerDay": "10",
    "days": 7,
    "amount": "70",
    "startsAt": "2026-10-02T15:00:00.000Z",
    "endsAt": "2026-10-09T15:00:00.000Z",
    "status": "ACTIVE",
    "expiryNotifiedAt": null,
    "createdAt": "2026-10-02T15:00:00.000Z",
    "updatedAt": "2026-10-02T15:00:00.000Z",
    "seller": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Moda Andina"
    },
    "product": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Polera oversize"
    },
    "paymentIntent": {
      "status": "PAID",
      "refundedAmount": "0"
    }
  }
]
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-admin-featured-placements-id-cancel"></a>

## `PATCH /admin/featured/placements/{id}/cancel`

**Cancelar destacado (reembolso prorrateado opcional)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `refund` | boolean | no | Reembolsar los días no usados (prorrateado) — por defecto `true` |

Ejemplo:

```json
{
  "refund": true
}
```

### Respuesta `200`

```json
{
  "message": "Destacado cancelado",
  "refunded": "50"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-admin-featured-revenue"></a>

## `GET /admin/featured/revenue`

**Ingresos por destacados por día**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `from` | query | string | sí |  |
| `to` | query | string | sí |  |

### Respuesta `200`

```json
{
  "total": "350",
  "count": 5,
  "days": [
    {
      "day": "2026-10-02",
      "amount": "70"
    }
  ]
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
