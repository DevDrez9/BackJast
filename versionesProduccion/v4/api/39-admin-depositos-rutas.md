# Admin: depósitos, rutas y mapa

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/warehouses`](#get-admin-warehouses) | JWT y rol `ADMIN` | Depósitos |
| `POST` | [`/admin/warehouses`](#post-admin-warehouses) | JWT y rol `ADMIN` | Crear depósito |
| `GET` | [`/admin/warehouses/{id}`](#get-admin-warehouses-id) | JWT y rol `ADMIN` | Detalle de un depósito |
| `PATCH` | [`/admin/warehouses/{id}`](#patch-admin-warehouses-id) | JWT y rol `ADMIN` | Editar depósito (ventana de rutas, capacidad, ubicación) |
| `POST` | [`/admin/warehouses/{id}/staff`](#post-admin-warehouses-id-staff) | JWT y rol `ADMIN` | Agregar operador al depósito |
| `DELETE` | [`/admin/warehouses/{id}/staff/{staffId}`](#delete-admin-warehouses-id-staff-staffid) | JWT y rol `ADMIN` | Quitar operador |
| `GET` | [`/admin/delivery/runs`](#get-admin-delivery-runs) | JWT y rol `ADMIN` | Rutas (filtros: depósito, estado, tipo, día) |
| `GET` | [`/admin/delivery/runs/{id}`](#get-admin-delivery-runs-id) | JWT y rol `ADMIN` | Detalle de una ruta |
| `PATCH` | [`/admin/delivery/runs/{id}/rider`](#patch-admin-delivery-runs-id-rider) | JWT y rol `ADMIN` | Reasignar (o liberar) una ruta que no salió |
| `POST` | [`/admin/delivery/runs/{id}/cancel`](#post-admin-delivery-runs-id-cancel) | JWT y rol `ADMIN` | Cancelar una ruta que no salió |
| `GET` | [`/admin/delivery/map`](#get-admin-delivery-map) | JWT y rol `ADMIN` | Mapa: repartidores conectados, rutas abiertas y depósitos |

---

<a id="get-admin-warehouses"></a>

## `GET /admin/warehouses`

**Depósitos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Respuesta `200`

Tipo: [WarehouseWithStaffDto](esquemas.md#warehousewithstaffdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "LPZ",
    "name": "Depósito La Paz",
    "department": "LA_PAZ",
    "city": "La Paz",
    "zone": "LA_PAZ:la paz el alto",
    "address": "Av. 6 de Agosto 2000",
    "lat": "-16.510300",
    "lng": "-68.126700",
    "phone": null,
    "isActive": true,
    "routeWindowStart": "08:00",
    "routeCutoff": "13:00",
    "deliveryWindowStart": "14:00",
    "deliveryWindowEnd": "19:00",
    "workDays": [
      1,
      2,
      3,
      4,
      5,
      6
    ],
    "maxStopsPerRun": 10,
    "maxPackagesPerRun": 30,
    "lastAutoRoutedOn": null,
    "lastAutoDeliveryRoutedOn": null,
    "createdAt": "2026-10-14T18:00:00.000Z",
    "updatedAt": "2026-10-14T18:00:00.000Z",
    "staff": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "isActive": true,
        "user": {}
      }
    ]
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-warehouses"></a>

## `POST /admin/warehouses`

**Crear depósito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `code` | string | sí | Código corto (2-8 letras/números), va en el código de estante |
| `name` | string | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `address` | string | sí |  |
| `lat` | number | sí |  |
| `lng` | number | sí |  |
| `phone` | string | no |  |
| `routeWindowStart` | string | no | RECOJO (mañana): desde qué hora se generan rutas de recojo (hora de Bolivia) |
| `routeCutoff` | string | no | RECOJO: corte de la mañana. A esta hora se genera la última ronda de recojo; lo listo después sale el próximo día hábil |
| `deliveryWindowStart` | string | no | REPARTO (tarde): inicio. A esta hora se generan solas las rutas de entrega |
| `deliveryWindowEnd` | string | no | REPARTO: fin de la tarde (no se generan rutas de entrega después) |
| `workDays` | string[] | no | Días hábiles: 1 = lunes … 7 = domingo |
| `maxStopsPerRun` | integer | no | Paradas máximas por ruta (con Mapbox v1 el tope es 11) |
| `maxPackagesPerRun` | integer | no | Paquetes máximos por ruta |

Ejemplo:

```json
{
  "code": "LPZ",
  "name": "Depósito La Paz",
  "department": "LA_PAZ",
  "city": "La Paz",
  "address": "Av. 6 de Agosto #123",
  "lat": -16.5103,
  "lng": -68.1253,
  "phone": "+59170000000",
  "routeWindowStart": "08:00",
  "routeCutoff": "13:00",
  "deliveryWindowStart": "14:00",
  "deliveryWindowEnd": "19:00",
  "workDays": [
    1,
    2,
    3,
    4,
    5,
    6
  ],
  "maxStopsPerRun": 10,
  "maxPackagesPerRun": 30
}
```

### Respuesta `201`

Tipo: [WarehouseEntity](esquemas.md#warehouseentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "LPZ",
  "name": "Depósito La Paz",
  "department": "LA_PAZ",
  "city": "La Paz",
  "zone": "LA_PAZ:la paz el alto",
  "address": "Av. 6 de Agosto 2000",
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": null,
  "isActive": true,
  "routeWindowStart": "08:00",
  "routeCutoff": "13:00",
  "deliveryWindowStart": "14:00",
  "deliveryWindowEnd": "19:00",
  "workDays": [
    1,
    2,
    3,
    4,
    5,
    6
  ],
  "maxStopsPerRun": 10,
  "maxPackagesPerRun": 30,
  "lastAutoRoutedOn": null,
  "lastAutoDeliveryRoutedOn": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z"
}
```

### Errores

- **400**: `La hora de inicio debe ser anterior al corte` · `Hora inválida (usa HH:mm)` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **409**: `Ya existe un depósito con ese código`

---

<a id="get-admin-warehouses-id"></a>

## `GET /admin/warehouses/{id}`

**Detalle de un depósito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [WarehouseWithStaffDto](esquemas.md#warehousewithstaffdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "LPZ",
  "name": "Depósito La Paz",
  "department": "LA_PAZ",
  "city": "La Paz",
  "zone": "LA_PAZ:la paz el alto",
  "address": "Av. 6 de Agosto 2000",
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": null,
  "isActive": true,
  "routeWindowStart": "08:00",
  "routeCutoff": "13:00",
  "deliveryWindowStart": "14:00",
  "deliveryWindowEnd": "19:00",
  "workDays": [
    1,
    2,
    3,
    4,
    5,
    6
  ],
  "maxStopsPerRun": 10,
  "maxPackagesPerRun": 30,
  "lastAutoRoutedOn": null,
  "lastAutoDeliveryRoutedOn": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "staff": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "isActive": true,
      "user": {}
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Depósito no encontrado`

---

<a id="patch-admin-warehouses-id"></a>

## `PATCH /admin/warehouses/{id}`

**Editar depósito (ventana de rutas, capacidad, ubicación)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `code` | string | no | Código corto (2-8 letras/números), va en el código de estante |
| `name` | string | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `address` | string | no |  |
| `lat` | number | no |  |
| `lng` | number | no |  |
| `phone` | string | no |  |
| `routeWindowStart` | string | no | RECOJO (mañana): desde qué hora se generan rutas de recojo (hora de Bolivia) |
| `routeCutoff` | string | no | RECOJO: corte de la mañana. A esta hora se genera la última ronda de recojo; lo listo después sale el próximo día hábil |
| `deliveryWindowStart` | string | no | REPARTO (tarde): inicio. A esta hora se generan solas las rutas de entrega |
| `deliveryWindowEnd` | string | no | REPARTO: fin de la tarde (no se generan rutas de entrega después) |
| `workDays` | string[] | no | Días hábiles: 1 = lunes … 7 = domingo |
| `maxStopsPerRun` | integer | no | Paradas máximas por ruta (con Mapbox v1 el tope es 11) |
| `maxPackagesPerRun` | integer | no | Paquetes máximos por ruta |
| `isActive` | boolean | no |  |

Ejemplo:

```json
{
  "code": "LPZ",
  "name": "Depósito La Paz",
  "department": "LA_PAZ",
  "city": "La Paz",
  "address": "Av. 6 de Agosto #123",
  "lat": -16.5103,
  "lng": -68.1253,
  "phone": "+59170000000",
  "routeWindowStart": "08:00",
  "routeCutoff": "13:00",
  "deliveryWindowStart": "14:00",
  "deliveryWindowEnd": "19:00",
  "workDays": [
    1,
    2,
    3,
    4,
    5,
    6
  ],
  "maxStopsPerRun": 10,
  "maxPackagesPerRun": 30,
  "isActive": true
}
```

### Respuesta `200`

Tipo: [WarehouseEntity](esquemas.md#warehouseentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "LPZ",
  "name": "Depósito La Paz",
  "department": "LA_PAZ",
  "city": "La Paz",
  "zone": "LA_PAZ:la paz el alto",
  "address": "Av. 6 de Agosto 2000",
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": null,
  "isActive": true,
  "routeWindowStart": "08:00",
  "routeCutoff": "13:00",
  "deliveryWindowStart": "14:00",
  "deliveryWindowEnd": "19:00",
  "workDays": [
    1,
    2,
    3,
    4,
    5,
    6
  ],
  "maxStopsPerRun": 10,
  "maxPackagesPerRun": 30,
  "lastAutoRoutedOn": null,
  "lastAutoDeliveryRoutedOn": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Depósito no encontrado`

---

<a id="post-admin-warehouses-id-staff"></a>

## `POST /admin/warehouses/{id}/staff`

**Agregar operador al depósito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Un usuario existente (`userId`) o uno nuevo (`email`, `phone`, `password`). Recibe el rol WAREHOUSE_OPERATOR.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `userId` | string | no | Usuario existente. Si no se envía, se crea uno con email/phone/password. |
| `email` | string | no |  |
| `phone` | string | no |  |
| `password` | string | no |  |
| `displayName` | string | no |  |

Ejemplo:

```json
{
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "email": "operador@jota.bo",
  "phone": "+59171111111",
  "password": "Clave123!",
  "displayName": "Juan (depósito)"
}
```

### Respuesta `201`

Tipo: [WarehouseWithStaffDto](esquemas.md#warehousewithstaffdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "LPZ",
  "name": "Depósito La Paz",
  "department": "LA_PAZ",
  "city": "La Paz",
  "zone": "LA_PAZ:la paz el alto",
  "address": "Av. 6 de Agosto 2000",
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": null,
  "isActive": true,
  "routeWindowStart": "08:00",
  "routeCutoff": "13:00",
  "deliveryWindowStart": "14:00",
  "deliveryWindowEnd": "19:00",
  "workDays": [
    1,
    2,
    3,
    4,
    5,
    6
  ],
  "maxStopsPerRun": 10,
  "maxPackagesPerRun": 30,
  "lastAutoRoutedOn": null,
  "lastAutoDeliveryRoutedOn": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "staff": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "isActive": true,
      "user": {}
    }
  ]
}
```

### Errores

- **400**: `Indica userId o los datos del usuario nuevo (email, phone, password)` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Depósito no encontrado` · `Usuario no encontrado`
- **409**: `El correo o celular ya están registrados`

---

<a id="delete-admin-warehouses-id-staff-staffid"></a>

## `DELETE /admin/warehouses/{id}/staff/{staffId}`

**Quitar operador**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |
| `staffId` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [WarehouseWithStaffDto](esquemas.md#warehousewithstaffdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "LPZ",
  "name": "Depósito La Paz",
  "department": "LA_PAZ",
  "city": "La Paz",
  "zone": "LA_PAZ:la paz el alto",
  "address": "Av. 6 de Agosto 2000",
  "lat": "-16.510300",
  "lng": "-68.126700",
  "phone": null,
  "isActive": true,
  "routeWindowStart": "08:00",
  "routeCutoff": "13:00",
  "deliveryWindowStart": "14:00",
  "deliveryWindowEnd": "19:00",
  "workDays": [
    1,
    2,
    3,
    4,
    5,
    6
  ],
  "maxStopsPerRun": 10,
  "maxPackagesPerRun": 30,
  "lastAutoRoutedOn": null,
  "lastAutoDeliveryRoutedOn": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "staff": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "isActive": true,
      "user": {}
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Operador no encontrado`

---

<a id="get-admin-delivery-runs"></a>

## `GET /admin/delivery/runs`

**Rutas (filtros: depósito, estado, tipo, día)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `warehouseId` | query | string | no |  |
| `status` | query | `PLANNED` \| `ASSIGNED` \| `IN_PROGRESS` \| `COMPLETED` \| `CANCELLED` | no |  |
| `type` | query | `PICKUP` \| `DELIVERY` \| `PRIORITY` | no |  |
| `date` | query | string | no |  |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [RunPageDto](esquemas.md#runpagedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "type": "DELIVERY",
      "status": "ASSIGNED",
      "warehouseId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "riderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "serviceDate": "2026-10-14T00:00:00.000Z",
      "provider": "LOCAL",
      "optimizationRef": null,
      "geometry": {
        "type": "LineString",
        "coordinates": [
          [
            -68.1267,
            -16.5103
          ],
          [
            -68.12,
            -16.52
          ]
        ]
      },
      "distanceM": 12500,
      "durationS": 2700,
      "plannedStartAt": "2026-10-14T18:00:00.000Z",
      "estimatedEndAt": "2026-10-14T18:00:00.000Z",
      "estimatedMinutes": 95,
      "createdById": null,
      "assignedAt": null,
      "startedAt": null,
      "completedAt": null,
      "cancelledAt": null,
      "createdAt": "2026-10-14T18:00:00.000Z",
      "updatedAt": "2026-10-14T18:00:00.000Z",
      "warehouse": {},
      "zone": {},
      "rider": {},
      "packages": 7,
      "stopsCount": 5,
      "stops": [
        {}
      ]
    }
  ],
  "total": 12,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-admin-delivery-runs-id"></a>

## `GET /admin/delivery/runs/{id}`

**Detalle de una ruta**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [DeliveryRunDto](esquemas.md#deliveryrundto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "type": "DELIVERY",
  "status": "ASSIGNED",
  "warehouseId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "riderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "serviceDate": "2026-10-14T00:00:00.000Z",
  "provider": "LOCAL",
  "optimizationRef": null,
  "geometry": {
    "type": "LineString",
    "coordinates": [
      [
        -68.1267,
        -16.5103
      ],
      [
        -68.12,
        -16.52
      ]
    ]
  },
  "distanceM": 12500,
  "durationS": 2700,
  "plannedStartAt": "2026-10-14T18:00:00.000Z",
  "estimatedEndAt": "2026-10-14T18:00:00.000Z",
  "estimatedMinutes": 95,
  "createdById": null,
  "assignedAt": null,
  "startedAt": null,
  "completedAt": null,
  "cancelledAt": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "warehouse": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "LPZ",
    "name": "Depósito La Paz",
    "address": "Av. 6 de Agosto 2000",
    "lat": "-16.510300",
    "lng": "-68.126700",
    "phone": null
  },
  "zone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "rider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "riderType": "STANDARD",
    "vehicleType": "MOTO",
    "licensePlate": "1234-ABC",
    "displayName": "Carlos Mamani",
    "phone": "70000000"
  },
  "packages": 7,
  "stopsCount": 5,
  "stops": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "runId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "sequence": 1,
      "type": "BUYER_DROPOFF",
      "status": "PENDING",
      "sellerId": null,
      "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "warehouseId": null,
      "lat": "-16.510300",
      "lng": "-68.126700",
      "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "zone": {},
      "etaAt": "2026-10-14T18:00:00.000Z",
      "legDurationS": 540,
      "legDistanceM": 2300,
      "arrivedAt": null,
      "completedAt": null,
      "failReason": null,
      "nearNotifiedAt": null,
      "arrivedNotifiedAt": null,
      "createdAt": "2026-10-14T18:00:00.000Z",
      "updatedAt": "2026-10-14T18:00:00.000Z",
      "seller": {},
      "orders": [
        {}
      ],
      "shipment": {}
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Ruta no encontrada`

---

<a id="patch-admin-delivery-runs-id-rider"></a>

## `PATCH /admin/delivery/runs/{id}/rider`

**Reasignar (o liberar) una ruta que no salió**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `riderId` | object | no | DeliveryProfile.id (null = liberar la ruta) — puede ser `null` |

Ejemplo:

```json
{
  "riderId": {}
}
```

### Respuesta `200`

Tipo: [DeliveryRunDto](esquemas.md#deliveryrundto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "type": "DELIVERY",
  "status": "ASSIGNED",
  "warehouseId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "riderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "serviceDate": "2026-10-14T00:00:00.000Z",
  "provider": "LOCAL",
  "optimizationRef": null,
  "geometry": {
    "type": "LineString",
    "coordinates": [
      [
        -68.1267,
        -16.5103
      ],
      [
        -68.12,
        -16.52
      ]
    ]
  },
  "distanceM": 12500,
  "durationS": 2700,
  "plannedStartAt": "2026-10-14T18:00:00.000Z",
  "estimatedEndAt": "2026-10-14T18:00:00.000Z",
  "estimatedMinutes": 95,
  "createdById": null,
  "assignedAt": null,
  "startedAt": null,
  "completedAt": null,
  "cancelledAt": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "warehouse": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "LPZ",
    "name": "Depósito La Paz",
    "address": "Av. 6 de Agosto 2000",
    "lat": "-16.510300",
    "lng": "-68.126700",
    "phone": null
  },
  "zone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "rider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "riderType": "STANDARD",
    "vehicleType": "MOTO",
    "licensePlate": "1234-ABC",
    "displayName": "Carlos Mamani",
    "phone": "70000000"
  },
  "packages": 7,
  "stopsCount": 5,
  "stops": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "runId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "sequence": 1,
      "type": "BUYER_DROPOFF",
      "status": "PENDING",
      "sellerId": null,
      "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "warehouseId": null,
      "lat": "-16.510300",
      "lng": "-68.126700",
      "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "zone": {},
      "etaAt": "2026-10-14T18:00:00.000Z",
      "legDurationS": 540,
      "legDistanceM": 2300,
      "arrivedAt": null,
      "completedAt": null,
      "failReason": null,
      "nearNotifiedAt": null,
      "arrivedNotifiedAt": null,
      "createdAt": "2026-10-14T18:00:00.000Z",
      "updatedAt": "2026-10-14T18:00:00.000Z",
      "seller": {},
      "orders": [
        {}
      ],
      "shipment": {}
    }
  ]
}
```

### Errores

- **400**: `Solo se reasigna una ruta que todavía no salió` · `El repartidor no opera en la zona del depósito` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Ruta no encontrada`

---

<a id="post-admin-delivery-runs-id-cancel"></a>

## `POST /admin/delivery/runs/{id}/cancel`

**Cancelar una ruta que no salió**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Ruta cancelada. Sus pedidos entrarán en la próxima generación."
}
```

### Errores

- **400**: `Solo se cancela una ruta que todavía no salió` · `La ruta ya tiene paquetes cargados: descárgalos antes de cancelarla`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Ruta no encontrada`

---

<a id="get-admin-delivery-map"></a>

## `GET /admin/delivery/map`

**Mapa: repartidores conectados, rutas abiertas y depósitos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `warehouseId` | query | string | no |  |
| `zone` | query | string | no |  |

### Respuesta `200`

Tipo: [AdminDeliveryMapDto](esquemas.md#admindeliverymapdto)

```json
{
  "warehouses": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "code": "LPZ",
      "name": "Depósito La Paz",
      "department": "LA_PAZ",
      "city": "La Paz",
      "zone": "LA_PAZ:la paz el alto",
      "address": "Av. 6 de Agosto 2000",
      "lat": "-16.510300",
      "lng": "-68.126700",
      "phone": null,
      "isActive": true,
      "routeWindowStart": "08:00",
      "routeCutoff": "13:00",
      "deliveryWindowStart": "14:00",
      "deliveryWindowEnd": "19:00",
      "workDays": [
        1,
        2,
        3,
        4,
        5,
        6
      ],
      "maxStopsPerRun": 10,
      "maxPackagesPerRun": 30,
      "lastAutoRoutedOn": null,
      "lastAutoDeliveryRoutedOn": null,
      "createdAt": "2026-10-14T18:00:00.000Z",
      "updatedAt": "2026-10-14T18:00:00.000Z"
    }
  ],
  "riders": [
    {
      "riderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "runId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "lat": -16.5103,
      "lng": -68.1267,
      "accuracy": 12,
      "heading": 90,
      "speed": 6.5,
      "ts": 1760464800000,
      "displayName": "Carlos Mamani"
    }
  ],
  "runs": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "type": "PICKUP",
      "status": "IN_PROGRESS",
      "riderId": null,
      "warehouseId": null,
      "distanceM": null,
      "durationS": null,
      "stops": [
        {}
      ]
    }
  ]
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
