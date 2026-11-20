# Admin: logística

Repartidores, tarifas, asignación, fallas y reporte de liquidación.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/admin/delivery/riders`](#post-admin-delivery-riders) | JWT y rol `ADMIN` | Crear cuenta de repartidor (verificada) |
| `GET` | [`/admin/delivery/riders`](#get-admin-delivery-riders) | JWT y rol `ADMIN` | Listar repartidores |
| `PATCH` | [`/admin/delivery/riders/{id}`](#patch-admin-delivery-riders-id) | JWT y rol `ADMIN` | Verificar / activar / editar repartidor |
| `GET` | [`/admin/delivery/rates`](#get-admin-delivery-rates) | JWT y rol `ADMIN` | Tarifas fijas de delivery |
| `POST` | [`/admin/delivery/rates`](#post-admin-delivery-rates) | JWT y rol `ADMIN` | Crear o actualizar tarifa fija de delivery |
| `DELETE` | [`/admin/delivery/rates/{id}`](#delete-admin-delivery-rates-id) | JWT y rol `ADMIN` | Eliminar tarifa de delivery |
| `GET` | [`/admin/delivery/intercity-rates`](#get-admin-delivery-intercity-rates) | JWT y rol `ADMIN` | Recargos interciudad |
| `POST` | [`/admin/delivery/intercity-rates`](#post-admin-delivery-intercity-rates) | JWT y rol `ADMIN` | Crear o actualizar recargo interciudad (envío + delivery extra) |
| `DELETE` | [`/admin/delivery/intercity-rates/{id}`](#delete-admin-delivery-intercity-rates-id) | JWT y rol `ADMIN` | Eliminar recargo interciudad |
| `GET` | [`/admin/delivery/shipments`](#get-admin-delivery-shipments) | JWT y rol `ADMIN` | Listar envíos |
| `PATCH` | [`/admin/delivery/shipments/{id}/assign`](#patch-admin-delivery-shipments-id-assign) | JWT y rol `ADMIN` | Asignar / reasignar repartidor |
| `POST` | [`/admin/delivery/shipments/{id}/arrived`](#post-admin-delivery-shipments-id-arrived) | JWT y rol `ADMIN` | Interciudad: llegó a la ciudad destino (WITH_CARRIER → AT_DEST_CITY) |
| `POST` | [`/admin/delivery/shipments/{id}/fail`](#post-admin-delivery-shipments-id-fail) | JWT y rol `ADMIN` | Marcar envío como fallido |
| `POST` | [`/admin/delivery/shipments/{id}/retry`](#post-admin-delivery-shipments-id-retry) | JWT y rol `ADMIN` | Reintentar entrega tras una falla |
| `POST` | [`/admin/delivery/shipments/{id}/return`](#post-admin-delivery-shipments-id-return) | JWT y rol `ADMIN` | Devolver envío a la tienda tras una falla |
| `GET` | [`/admin/delivery/report`](#get-admin-delivery-report) | JWT y rol `ADMIN` | Reporte de entregas por repartidor (para liquidar fuera de la app) |

---

<a id="post-admin-delivery-riders"></a>

## `POST /admin/delivery/riders`

**Crear cuenta de repartidor (verificada)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |
| `phone` | string | sí |  |
| `password` | string | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `vehicleType` | string | no |  |
| `licensePlate` | string | no |  |
| `riderType` | `PRIORITY` \| `STANDARD` | no | PRIORITY: envíos prioritarios del pool. STANDARD: rutas desde el depósito. — por defecto `"STANDARD"` |
| `displayName` | string | no | Nombre visible (por defecto, derivado del correo) |

Ejemplo:

```json
{
  "email": "repartidor1@mail.com",
  "phone": "70000001",
  "password": "ClaveSegura123",
  "department": "LA_PAZ",
  "city": "La Paz",
  "vehicleType": "Moto",
  "licensePlate": "1234ABC",
  "riderType": "PRIORITY",
  "displayName": "Carlos Mamani"
}
```

### Respuesta `201`

Tipo: [AdminRiderDto](esquemas.md#adminriderdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "isVerified": true,
  "isActive": true,
  "department": "LA_PAZ",
  "city": "La Paz",
  "vehicleType": "Moto",
  "licensePlate": "1234ABC",
  "riderType": "STANDARD",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "repartidor1@mail.com",
    "displayName": "Carlos Mamani",
    "phone": "70000001",
    "status": "ACTIVE"
  }
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **409**: `El correo o celular ya están registrados`

---

<a id="get-admin-delivery-riders"></a>

## `GET /admin/delivery/riders`

**Listar repartidores**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

`pending=true` solo los no verificados; sin `pending`, todos.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `pending` | query | boolean | no | true = solo los no verificados. Sin valor: todos |

### Respuesta `200`

Tipo: [AdminRiderDto](esquemas.md#adminriderdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "isVerified": true,
    "isActive": true,
    "department": "LA_PAZ",
    "city": "La Paz",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC",
    "riderType": "STANDARD",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "user": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "email": "repartidor1@mail.com",
      "displayName": "Carlos Mamani",
      "phone": "70000001",
      "status": "ACTIVE"
    }
  }
]
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-admin-delivery-riders-id"></a>

## `PATCH /admin/delivery/riders/{id}`

**Verificar / activar / editar repartidor**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

`id` = DeliveryProfile.id

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `isVerified` | boolean | no |  |
| `isActive` | boolean | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `vehicleType` | string | no |  |
| `licensePlate` | string | no |  |
| `riderType` | `PRIORITY` \| `STANDARD` | no |  |
| `displayName` | string | no |  |

Ejemplo:

```json
{
  "isVerified": true,
  "isActive": true,
  "department": "LA_PAZ",
  "city": "string",
  "vehicleType": "string",
  "licensePlate": "string",
  "riderType": "PRIORITY",
  "displayName": "Carlos Mamani"
}
```

### Respuesta `200`

Tipo: [AdminRiderDto](esquemas.md#adminriderdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "isVerified": true,
  "isActive": true,
  "department": "LA_PAZ",
  "city": "La Paz",
  "vehicleType": "Moto",
  "licensePlate": "1234ABC",
  "riderType": "STANDARD",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "repartidor1@mail.com",
    "displayName": "Carlos Mamani",
    "phone": "70000001",
    "status": "ACTIVE"
  }
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Repartidor no encontrado`

---

<a id="get-admin-delivery-rates"></a>

## `GET /admin/delivery/rates`

**Tarifas fijas de delivery**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Respuesta `200`

Tipo: [DeliveryRateEntity](esquemas.md#deliveryrateentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "department": "LA_PAZ",
    "city": "La Paz",
    "fee": "15",
    "priorityFee": "25",
    "isActive": true,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-delivery-rates"></a>

## `POST /admin/delivery/rates`

**Crear o actualizar tarifa fija de delivery**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Sin department/city = tarifa general; con department = por departamento; con city = por ciudad. Gana la más específica.

`priorityFee` = tarifa del delivery prioritario de esa misma tarifa (se cobra en vez de `fee` cuando el comprador elige PRIORITY; solo envíos locales). `null` = sin prioritario; omitirlo al actualizar conserva el valor actual. No puede ser menor que `fee`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Vacío = tarifa general |
| `city` | string | no | Vacío = todo el departamento |
| `fee` | number | sí | Costo fijo del delivery en Bs |
| `priorityFee` | object | no | Tarifa del delivery PRIORITARIO en Bs (independiente de `fee`, no puede ser menor). `null` = sin prioritario en esta tarifa. Si no se envía, al actualizar se conserva la que tenía. Solo aplica a envíos locales. — puede ser `null` |
| `isActive` | boolean | no | por defecto `true` |

Ejemplo:

```json
{
  "department": "LA_PAZ",
  "city": "La Paz",
  "fee": 15,
  "priorityFee": 25,
  "isActive": true
}
```

### Respuesta `201`

Tipo: [DeliveryRateEntity](esquemas.md#deliveryrateentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "department": "LA_PAZ",
  "city": "La Paz",
  "fee": "15",
  "priorityFee": "25",
  "isActive": true,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Para una tarifa por ciudad indica también el departamento` · `La tarifa prioritaria no puede ser menor que la tarifa normal` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="delete-admin-delivery-rates-id"></a>

## `DELETE /admin/delivery/rates/{id}`

**Eliminar tarifa de delivery**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Tarifa eliminada"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Tarifa no encontrada`

---

<a id="get-admin-delivery-intercity-rates"></a>

## `GET /admin/delivery/intercity-rates`

**Recargos interciudad**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Respuesta `200`

Tipo: [IntercityRateEntity](esquemas.md#intercityrateentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "originDepartment": "LA_PAZ",
    "destDepartment": "SANTA_CRUZ",
    "shippingFee": "25",
    "extraDeliveryFee": "10",
    "estimatedDays": 2,
    "isActive": true,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-delivery-intercity-rates"></a>

## `POST /admin/delivery/intercity-rates`

**Crear o actualizar recargo interciudad (envío + delivery extra)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `shippingFee` | number | sí | Transporte entre ciudades (Bs) |
| `extraDeliveryFee` | number | sí | Delivery extra en la ciudad destino (Bs) |
| `estimatedDays` | integer | no | por defecto `2` |
| `isActive` | boolean | no | por defecto `true` |

Ejemplo:

```json
{
  "originDepartment": "LA_PAZ",
  "destDepartment": "LA_PAZ",
  "shippingFee": 25,
  "extraDeliveryFee": 10,
  "estimatedDays": 2,
  "isActive": true
}
```

### Respuesta `201`

Tipo: [IntercityRateEntity](esquemas.md#intercityrateentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "originDepartment": "LA_PAZ",
  "destDepartment": "SANTA_CRUZ",
  "shippingFee": "25",
  "extraDeliveryFee": "10",
  "estimatedDays": 2,
  "isActive": true,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="delete-admin-delivery-intercity-rates-id"></a>

## `DELETE /admin/delivery/intercity-rates/{id}`

**Eliminar recargo interciudad**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Tarifa eliminada"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Tarifa no encontrada`

---

<a id="get-admin-delivery-shipments"></a>

## `GET /admin/delivery/shipments`

**Listar envíos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Paginado. Cada envío tiene el formato del repartidor (órdenes con tienda y su zona/pin de recojo) más `pickupRider` / `dropoffRider` y `buyerName`. Excluye los checkouts sin pagar.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `AT_WAREHOUSE` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | no |  |
| `city` | query | string | no |  |
| `deliveryType` | query | `STANDARD` \| `PRIORITY` | no | Solo envíos normales o prioritarios |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [AdminShipmentListDto](esquemas.md#adminshipmentlistdto)

```json
{
  "data": [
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
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "leg": "PICKUP",
      "buyerName": "Daniela Rojas",
      "orders": [
        {}
      ]
    }
  ],
  "total": 37,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-admin-delivery-shipments-id-assign"></a>

## `PATCH /admin/delivery/shipments/{id}/assign`

**Asignar / reasignar repartidor**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `deliveryProfileId` | string | sí | DeliveryProfile.id del repartidor |
| `leg` | `PICKUP` \| `DROPOFF` | sí | PICKUP = recojo en origen; DROPOFF = entrega en destino (interciudad) |

Ejemplo:

```json
{
  "deliveryProfileId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "leg": "PICKUP"
}
```

### Respuesta `200`

Tipo: [AdminShipmentActionDto](esquemas.md#adminshipmentactiondto)

```json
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
  "dropoffZone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "dropoffReference": "Edificio azul, piso 3",
  "dropoffLat": "-16.510300",
  "dropoffLng": "-68.126700",
  "dropoffPhone": "70000000",
  "pickupDeliveryId": null,
  "dropoffDeliveryId": null,
  "pickupRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
  "dropoffRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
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
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "message": "Repartidor asignado"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Envío no encontrado`

---

<a id="post-admin-delivery-shipments-id-arrived"></a>

## `POST /admin/delivery/shipments/{id}/arrived`

**Interciudad: llegó a la ciudad destino (WITH_CARRIER → AT_DEST_CITY)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [AdminShipmentActionDto](esquemas.md#adminshipmentactiondto)

```json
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
  "dropoffZone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "dropoffReference": "Edificio azul, piso 3",
  "dropoffLat": "-16.510300",
  "dropoffLng": "-68.126700",
  "dropoffPhone": "70000000",
  "pickupDeliveryId": null,
  "dropoffDeliveryId": null,
  "pickupRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
  "dropoffRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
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
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "message": "Repartidor asignado"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Envío no encontrado`

---

<a id="post-admin-delivery-shipments-id-fail"></a>

## `POST /admin/delivery/shipments/{id}/fail`

**Marcar envío como fallido**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

Ejemplo:

```json
{
  "reason": "string"
}
```

### Respuesta `201`

Tipo: [AdminShipmentActionDto](esquemas.md#adminshipmentactiondto)

```json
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
  "dropoffZone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "dropoffReference": "Edificio azul, piso 3",
  "dropoffLat": "-16.510300",
  "dropoffLng": "-68.126700",
  "dropoffPhone": "70000000",
  "pickupDeliveryId": null,
  "dropoffDeliveryId": null,
  "pickupRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
  "dropoffRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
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
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "message": "Repartidor asignado"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-delivery-shipments-id-retry"></a>

## `POST /admin/delivery/shipments/{id}/retry`

**Reintentar entrega tras una falla**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [AdminShipmentActionDto](esquemas.md#adminshipmentactiondto)

```json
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
  "dropoffZone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "dropoffReference": "Edificio azul, piso 3",
  "dropoffLat": "-16.510300",
  "dropoffLng": "-68.126700",
  "dropoffPhone": "70000000",
  "pickupDeliveryId": null,
  "dropoffDeliveryId": null,
  "pickupRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
  "dropoffRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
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
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "message": "Repartidor asignado"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-delivery-shipments-id-return"></a>

## `POST /admin/delivery/shipments/{id}/return`

**Devolver envío a la tienda tras una falla**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [AdminShipmentActionDto](esquemas.md#adminshipmentactiondto)

```json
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
  "dropoffZone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "receptionFrom": "15:00",
  "receptionTo": "18:00",
  "dropoffReference": "Edificio azul, piso 3",
  "dropoffLat": "-16.510300",
  "dropoffLng": "-68.126700",
  "dropoffPhone": "70000000",
  "pickupDeliveryId": null,
  "dropoffDeliveryId": null,
  "pickupRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
  "dropoffRider": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "displayName": "Carlos Mamani",
    "phone": "+59170000001",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC"
  },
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
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "message": "Repartidor asignado"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-admin-delivery-report"></a>

## `GET /admin/delivery/report`

**Reporte de entregas por repartidor (para liquidar fuera de la app)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

`byDeliveryType` separa envíos y cobros de delivery normal y prioritario; en cada repartidor, `priorityDeliveries` y `priorityFees`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `from` | query | string | sí |  |
| `to` | query | string | sí |  |

### Respuesta `200`

Tipo: [DeliveryReportDto](esquemas.md#deliveryreportdto)

```json
{
  "from": "2026-10-01T00:00:00.000Z",
  "to": "2026-10-31T23:59:59.999Z",
  "totalShipments": 40,
  "totalFees": "600",
  "byDeliveryType": {
    "STANDARD": {},
    "PRIORITY": {}
  },
  "items": [
    {
      "deliveryProfileId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "rider": {},
      "deliveries": 12,
      "pickups": 10,
      "dropoffs": 12,
      "shipments": [
        "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
      ],
      "collectedFees": "180",
      "priorityDeliveries": 3,
      "priorityFees": "75"
    }
  ]
}
```

### Errores

- **400**: `Rango de fechas inválido` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
