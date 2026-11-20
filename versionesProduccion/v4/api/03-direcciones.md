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
    "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "zone": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "name": "Sopocachi",
      "code": "SOP",
      "color": "#E53935",
      "textColor": "#FFFFFF",
      "city": "La Paz",
      "department": "LA_PAZ"
    },
    "reference": "Portón negro, frente a la farmacia",
    "lat": "-16.510300",
    "lng": "-68.126700",
    "phone": "70000000",
    "receptionFrom": "15:00",
    "receptionTo": "18:00",
    "needsUpdate": false,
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
| `zoneId` | string | sí | Zona de reparto (GET /delivery-zones). Define departamento y ciudad. |
| `lat` | number | sí | Pin de entrega |
| `lng` | number | sí |  |
| `reference` | string | no | Referencia corta para encontrar el lugar |
| `phone` | string | sí | Teléfono de contacto para la entrega |
| `receptionFrom` | object | no | Desde qué hora puede recibir (hora de Bolivia). Junto con receptionTo; null = cualquier hora del reparto — puede ser `null` |
| `receptionTo` | object | no | Hasta qué hora puede recibir — puede ser `null` |
| `isDefault` | boolean | no | por defecto `false` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Obsoleto: se toma de la zona (se ignora) |
| `city` | string | no | Obsoleto: se toma de la zona (se ignora) |

Ejemplo:

```json
{
  "label": "Casa",
  "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "lat": -16.5103,
  "lng": -68.1267,
  "reference": "Portón negro, frente a la farmacia",
  "phone": "70000000",
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "isDefault": true,
  "department": "LA_PAZ",
  "city": "string"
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
  "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "zone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "reference": "Portón negro, frente a la farmacia",
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": "70000000",
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "needsUpdate": false,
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
| `zoneId` | string | no | Zona de reparto (GET /delivery-zones). Define departamento y ciudad. |
| `lat` | number | no | Pin de entrega |
| `lng` | number | no |  |
| `reference` | string | no | Referencia corta para encontrar el lugar |
| `phone` | string | no | Teléfono de contacto para la entrega |
| `receptionFrom` | object | no | Desde qué hora puede recibir (hora de Bolivia). Junto con receptionTo; null = cualquier hora del reparto — puede ser `null` |
| `receptionTo` | object | no | Hasta qué hora puede recibir — puede ser `null` |
| `isDefault` | boolean | no | por defecto `false` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Obsoleto: se toma de la zona (se ignora) |
| `city` | string | no | Obsoleto: se toma de la zona (se ignora) |

Ejemplo:

```json
{
  "label": "Casa",
  "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "lat": -16.5103,
  "lng": -68.1267,
  "reference": "Portón negro, frente a la farmacia",
  "phone": "70000000",
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "isDefault": true,
  "department": "LA_PAZ",
  "city": "string"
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
  "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "zone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "reference": "Portón negro, frente a la farmacia",
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": "70000000",
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "needsUpdate": false,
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
