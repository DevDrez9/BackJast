# Admin: zonas de reparto

Alta, edición y baja de zonas con color (único por área de reparto).

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/delivery-zones`](#get-admin-delivery-zones) | JWT y rol `ADMIN` | Zonas de reparto (con cantidad de direcciones y tiendas) |
| `POST` | [`/admin/delivery-zones`](#post-admin-delivery-zones) | JWT y rol `ADMIN` | Crear zona de reparto |
| `GET` | [`/admin/delivery-zones/{id}`](#get-admin-delivery-zones-id) | JWT y rol `ADMIN` | Detalle de una zona |
| `PATCH` | [`/admin/delivery-zones/{id}`](#patch-admin-delivery-zones-id) | JWT y rol `ADMIN` | Editar zona (nombre, código, color, orden, activa) |
| `DELETE` | [`/admin/delivery-zones/{id}`](#delete-admin-delivery-zones-id) | JWT y rol `ADMIN` | Desactivar zona |

---

<a id="get-admin-delivery-zones"></a>

## `GET /admin/delivery-zones`

**Zonas de reparto (con cantidad de direcciones y tiendas)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `department` | query | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | query | string | no | Zonas de esa ciudad |
| `includeInactive` | query | boolean | no | Incluir zonas inactivas |

### Respuesta `200`

Tipo: [AdminDeliveryZoneDto](esquemas.md#admindeliveryzonedto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "department": "LA_PAZ",
    "city": "La Paz",
    "area": "LA_PAZ:la paz el alto",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "sortOrder": 0,
    "isActive": true,
    "createdAt": "2026-10-14T18:00:00.000Z",
    "updatedAt": "2026-10-14T18:00:00.000Z",
    "_count": {
      "addresses": 12,
      "stores": 3
    }
  }
]
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-delivery-zones"></a>

## `POST /admin/delivery-zones`

**Crear zona de reparto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Nombre, código corto y color (#RRGGBB). El color no se repite entre las zonas activas de la misma área de reparto (p. ej. La Paz – El Alto).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `name` | string | sí | Nombre que ven el comprador y la tienda al elegir su zona |
| `code` | string | sí | Código corto (1-6 letras/números) que se imprime en la etiqueta |
| `color` | string | sí | Color de la zona (#RRGGBB): etiqueta QR, estantes y mapa. Único entre las zonas activas del área |
| `sortOrder` | integer | no | Orden en la lista |

Ejemplo:

```json
{
  "department": "LA_PAZ",
  "city": "La Paz",
  "name": "Sopocachi",
  "code": "SOP",
  "color": "#E53935",
  "sortOrder": 10
}
```

### Respuesta `201`

Tipo: [AdminDeliveryZoneDto](esquemas.md#admindeliveryzonedto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "department": "LA_PAZ",
  "city": "La Paz",
  "area": "LA_PAZ:la paz el alto",
  "name": "Sopocachi",
  "code": "SOP",
  "color": "#E53935",
  "textColor": "#FFFFFF",
  "sortOrder": 0,
  "isActive": true,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "_count": {
    "addresses": 12,
    "stores": 3
  }
}
```

### Errores

- **400**: `El color debe tener el formato #RRGGBB` · `El código de la zona debe tener de 1 a 6 letras o números` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **409**: `El color #RRGGBB ya lo usa la zona X` · `Ya existe una zona con ese nombre o código en esta ciudad/área`

---

<a id="get-admin-delivery-zones-id"></a>

## `GET /admin/delivery-zones/{id}`

**Detalle de una zona**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [AdminDeliveryZoneDto](esquemas.md#admindeliveryzonedto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "department": "LA_PAZ",
  "city": "La Paz",
  "area": "LA_PAZ:la paz el alto",
  "name": "Sopocachi",
  "code": "SOP",
  "color": "#E53935",
  "textColor": "#FFFFFF",
  "sortOrder": 0,
  "isActive": true,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "_count": {
    "addresses": 12,
    "stores": 3
  }
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Zona no encontrada`

---

<a id="patch-admin-delivery-zones-id"></a>

## `PATCH /admin/delivery-zones/{id}`

**Editar zona (nombre, código, color, orden, activa)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `name` | string | no | Nombre que ven el comprador y la tienda al elegir su zona |
| `code` | string | no | Código corto (1-6 letras/números) que se imprime en la etiqueta |
| `color` | string | no | Color de la zona (#RRGGBB): etiqueta QR, estantes y mapa. Único entre las zonas activas del área |
| `sortOrder` | integer | no | Orden en la lista |
| `isActive` | boolean | no | false = la zona deja de ofrecerse (las direcciones que la usan deben elegir otra) |

Ejemplo:

```json
{
  "department": "LA_PAZ",
  "city": "La Paz",
  "name": "Sopocachi",
  "code": "SOP",
  "color": "#E53935",
  "sortOrder": 10,
  "isActive": true
}
```

### Respuesta `200`

Tipo: [AdminDeliveryZoneDto](esquemas.md#admindeliveryzonedto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "department": "LA_PAZ",
  "city": "La Paz",
  "area": "LA_PAZ:la paz el alto",
  "name": "Sopocachi",
  "code": "SOP",
  "color": "#E53935",
  "textColor": "#FFFFFF",
  "sortOrder": 0,
  "isActive": true,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "_count": {
    "addresses": 12,
    "stores": 3
  }
}
```

### Errores

- **400**: `La zona tiene envíos en curso: no se puede mover a otra ciudad` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Zona no encontrada`
- **409**: `El color #RRGGBB ya lo usa la zona X`

---

<a id="delete-admin-delivery-zones-id"></a>

## `DELETE /admin/delivery-zones/{id}`

**Desactivar zona**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Zona desactivada. Las direcciones y tiendas que la usan deberán elegir otra zona."
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Zona no encontrada`
