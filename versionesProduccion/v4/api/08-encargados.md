# Encargados de tienda

Encargados de tienda (máx. 4) y sus métricas de atención del chat.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/stores/staff/me/metrics`](#get-stores-staff-me-metrics) | JWT y rol `STORE_MANAGER` | Mis métricas de respuesta (encargado) |
| `GET` | [`/stores/staff/metrics`](#get-stores-staff-metrics) | JWT y rol `SELLER` | Eficiencia de los encargados: mensajes respondidos por hora |
| `GET` | [`/stores/staff`](#get-stores-staff) | JWT y rol `SELLER` | Listar encargados de mi tienda |
| `POST` | [`/stores/staff`](#post-stores-staff) | JWT y rol `SELLER` | Agregar encargado (máximo 4 activos) |
| `PATCH` | [`/stores/staff/{id}`](#patch-stores-staff-id) | JWT y rol `SELLER` | Activar/desactivar encargado o cambiar permisos |
| `DELETE` | [`/stores/staff/{id}`](#delete-stores-staff-id) | JWT y rol `SELLER` | Quitar encargado |

---

<a id="get-stores-staff-me-metrics"></a>

## `GET /stores/staff/me/metrics`

**Mis métricas de respuesta (encargado)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `STORE_MANAGER`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `from` | query | string | no | Por defecto: últimas 24 h |
| `to` | query | string | no | Por defecto: ahora |
| `granularity` | query | `hour` \| `day` | no |  |
| `staffUserId` | query | string | no | Filtrar por un encargado (User.id) |

### Respuesta `200`

Tipo: [StaffMetricsResponseDto](esquemas.md#staffmetricsresponsedto)

```json
{
  "from": "2026-09-30T14:00:00.000Z",
  "to": "2026-09-30T14:00:00.000Z",
  "granularity": "hour",
  "timezone": "UTC",
  "items": [
    {
      "staffUserId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "email": "encargado@tienda.com",
      "displayName": "Lucía Quispe",
      "role": "STAFF",
      "totals": {},
      "series": [
        {}
      ]
    }
  ]
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres encargado activo de una tienda`

---

<a id="get-stores-staff-metrics"></a>

## `GET /stores/staff/metrics`

**Eficiencia de los encargados: mensajes respondidos por hora**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Por encargado (y el dueño): mensajes enviados, conversaciones atendidas, tiempo medio de respuesta, horas con actividad, mensajes por hora activa y máximo en una hora, más la serie por hora (UTC) o por día (hora de Bolivia). Por defecto: últimas 24 h.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `from` | query | string | no | Por defecto: últimas 24 h |
| `to` | query | string | no | Por defecto: ahora |
| `granularity` | query | `hour` \| `day` | no |  |
| `staffUserId` | query | string | no | Filtrar por un encargado (User.id) |

### Respuesta `200`

Tipo: [StaffMetricsResponseDto](esquemas.md#staffmetricsresponsedto)

```json
{
  "from": "2026-09-30T14:00:00.000Z",
  "to": "2026-09-30T14:00:00.000Z",
  "granularity": "hour",
  "timezone": "UTC",
  "items": [
    {
      "staffUserId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "email": "encargado@tienda.com",
      "displayName": "Lucía Quispe",
      "role": "STAFF",
      "totals": {},
      "series": [
        {}
      ]
    }
  ]
}
```

### Errores

- **400**: `Rango de fechas inválido` · `El rango máximo es de 92 días` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede gestionar encargados`

---

<a id="get-stores-staff"></a>

## `GET /stores/staff`

**Listar encargados de mi tienda**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

### Respuesta `200`

Tipo: [StoreStaffEntity](esquemas.md#storestaffentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "isActive": true,
    "canPrepareOrders": false,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "user": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "email": "encargado@tienda.com",
      "displayName": "Lucía Quispe",
      "phone": "70000002",
      "profilePictureUrl": null,
      "status": "ACTIVE"
    }
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede gestionar encargados`

---

<a id="post-stores-staff"></a>

## `POST /stores/staff`

**Agregar encargado (máximo 4 activos)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Crea una cuenta con rol STORE_MANAGER o vincula una existente por correo.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí | Si ya existe una cuenta con este correo, se vincula como encargado |
| `phone` | string | no | Obligatorio si la cuenta es nueva |
| `password` | string | no | Contraseña inicial (obligatoria si la cuenta es nueva). El encargado debería cambiarla |
| `displayName` | string | no | Nombre visible si la cuenta es nueva (por defecto, derivado del correo) |
| `canPrepareOrders` | boolean | no | Puede marcar pedidos como listos para el repartidor — por defecto `false` |

Ejemplo:

```json
{
  "email": "encargado@tienda.com",
  "phone": "70000002",
  "password": "ClaveInicial123",
  "displayName": "Lucía Quispe",
  "canPrepareOrders": true
}
```

### Respuesta `201`

Tipo: [StoreStaffEntity](esquemas.md#storestaffentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "isActive": true,
  "canPrepareOrders": false,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "encargado@tienda.com",
    "displayName": "Lucía Quispe",
    "phone": "70000002",
    "profilePictureUrl": null,
    "status": "ACTIVE"
  }
}
```

### Errores

- **400**: `Tu tienda ya tiene 4 encargados activos (máximo permitido)` · `Para una cuenta nueva indica celular y contraseña inicial` · `Ese usuario ya tiene su propia tienda` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede gestionar encargados`
- **409**: `Ese usuario ya es encargado de tu tienda` · `Ese usuario ya es encargado de otra tienda` · `El correo o celular ya están registrados`

---

<a id="patch-stores-staff-id"></a>

## `PATCH /stores/staff/{id}`

**Activar/desactivar encargado o cambiar permisos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `isActive` | boolean | no |  |
| `canPrepareOrders` | boolean | no |  |

Ejemplo:

```json
{
  "isActive": true,
  "canPrepareOrders": true
}
```

### Respuesta `200`

Tipo: [StoreStaffEntity](esquemas.md#storestaffentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "isActive": true,
  "canPrepareOrders": false,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "encargado@tienda.com",
    "displayName": "Lucía Quispe",
    "phone": "70000002",
    "profilePictureUrl": null,
    "status": "ACTIVE"
  }
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede gestionar encargados`
- **404**: `Encargado no encontrado`

---

<a id="delete-stores-staff-id"></a>

## `DELETE /stores/staff/{id}`

**Quitar encargado**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Encargado eliminado"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede gestionar encargados`
- **404**: `Encargado no encontrado`
