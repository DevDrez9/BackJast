# Direcciones de entrega

Direcciones de entrega del comprador (las usa el checkout).

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/users/me/addresses`](#get-users-me-addresses) | JWT y rol `BUYER` | Mis direcciones de entrega |
| `POST` | [`/users/me/addresses`](#post-users-me-addresses) | JWT y rol `BUYER` | Agregar dirección de entrega |
| `PATCH` | [`/users/me/addresses/{id}`](#patch-users-me-addresses-id) | JWT y rol `BUYER` | Editar dirección |
| `DELETE` | [`/users/me/addresses/{id}`](#delete-users-me-addresses-id) | JWT y rol `BUYER` | Eliminar dirección |

---

<a id="get-users-me-addresses"></a>

## `GET /users/me/addresses`

**Mis direcciones de entrega**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

### Respuesta `200`

Tipo: [BuyerAddressEntity](esquemas.md#buyeraddressentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "label": "Casa",
    "department": "LA_PAZ",
    "city": "La Paz",
    "address": "Av. Arce #123",
    "reference": null,
    "lat": "-16.510300",
    "lng": "-68.126700",
    "phone": "70000000",
    "isDefault": true,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-users-me-addresses"></a>

## `POST /users/me/addresses`

**Agregar dirección de entrega**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `label` | string | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `address` | string | sí |  |
| `reference` | string | no |  |
| `lat` | number | no |  |
| `lng` | number | no |  |
| `phone` | string | sí | Teléfono de contacto para la entrega |
| `isDefault` | boolean | no | por defecto `false` |

Ejemplo:

```json
{
  "label": "Casa",
  "department": "LA_PAZ",
  "city": "La Paz",
  "address": "Av. Arce #123, Sopocachi",
  "reference": "Edificio azul, piso 3",
  "lat": -16.5103,
  "lng": -68.1267,
  "phone": "70000000",
  "isDefault": true
}
```

### Respuesta `201`

Tipo: [BuyerAddressEntity](esquemas.md#buyeraddressentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "label": "Casa",
  "department": "LA_PAZ",
  "city": "La Paz",
  "address": "Av. Arce #123",
  "reference": null,
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": "70000000",
  "isDefault": true,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Máximo 10 direcciones guardadas` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-users-me-addresses-id"></a>

## `PATCH /users/me/addresses/{id}`

**Editar dirección**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `label` | string | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `address` | string | no |  |
| `reference` | string | no |  |
| `lat` | number | no |  |
| `lng` | number | no |  |
| `phone` | string | no | Teléfono de contacto para la entrega |
| `isDefault` | boolean | no | por defecto `false` |

Ejemplo:

```json
{
  "label": "Casa",
  "department": "LA_PAZ",
  "city": "La Paz",
  "address": "Av. Arce #123, Sopocachi",
  "reference": "Edificio azul, piso 3",
  "lat": -16.5103,
  "lng": -68.1267,
  "phone": "70000000",
  "isDefault": true
}
```

### Respuesta `200`

Tipo: [BuyerAddressEntity](esquemas.md#buyeraddressentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "label": "Casa",
  "department": "LA_PAZ",
  "city": "La Paz",
  "address": "Av. Arce #123",
  "reference": null,
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": "70000000",
  "isDefault": true,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Dirección no encontrada`

---

<a id="delete-users-me-addresses-id"></a>

## `DELETE /users/me/addresses/{id}`

**Eliminar dirección**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Dirección eliminada"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Dirección no encontrada`
