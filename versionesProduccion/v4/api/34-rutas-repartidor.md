# Rutas del repartidor estándar

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery/runs/available`](#get-delivery-runs-available) | JWT y rol `DELIVERY` | Rutas estándar disponibles en mi zona |
| `GET` | [`/delivery/runs`](#get-delivery-runs) | JWT y rol `DELIVERY` | Mis rutas (activas; ?all=true incluye terminadas) |
| `GET` | [`/delivery/runs/{id}`](#get-delivery-runs-id) | JWT y rol `DELIVERY` | Detalle de mi ruta (paradas en orden, ETA, geometría) |
| `POST` | [`/delivery/runs/{id}/accept`](#post-delivery-runs-id-accept) | JWT y rol `DELIVERY` | Aceptar una ruta |
| `POST` | [`/delivery/runs/{id}/start`](#post-delivery-runs-id-start) | JWT y rol `DELIVERY` | Iniciar la ruta |
| `POST` | [`/delivery/runs/{id}/stops/{stopId}/arrived`](#post-delivery-runs-id-stops-stopid-arrived) | JWT y rol `DELIVERY` | Botón "Llegué" (si el GPS falla): avisa a la tienda o al comprador |
| `POST` | [`/delivery/runs/{id}/stops/{stopId}/fail`](#post-delivery-runs-id-stops-stopid-fail) | JWT y rol `DELIVERY` | Recojo fallido en una tienda |
| `POST` | [`/delivery/location`](#post-delivery-location) | JWT y rol `DELIVERY` | Enviar mi ubicación (respaldo HTTP / lote sin señal) |

---

<a id="get-delivery-runs-available"></a>

## `GET /delivery/runs/available`

**Rutas estándar disponibles en mi zona**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Rutas de RECOJO (depósito → tiendas → depósito) y de ENTREGA (depósito → compradores) generadas y sin repartidor. Solo repartidores STANDARD. La dirección de los compradores se ve al aceptar.

### Respuesta `200`

Tipo: [DeliveryRunDto](esquemas.md#deliveryrundto)[]

```json
[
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
]
```

### Errores

- **400**: `Configura tu ciudad base para ver envíos disponibles`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva`

---

<a id="get-delivery-runs"></a>

## `GET /delivery/runs`

**Mis rutas (activas; ?all=true incluye terminadas)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `all` | query | `true` \| `false` | no | true = incluye rutas terminadas (máx. 50) |

### Respuesta `200`

Tipo: [DeliveryRunDto](esquemas.md#deliveryrundto)[]

```json
[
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
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva`

---

<a id="get-delivery-runs-id"></a>

## `GET /delivery/runs/{id}`

**Detalle de mi ruta (paradas en orden, ETA, geometría)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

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
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva` · `Esta ruta no es tuya`
- **404**: `Ruta no encontrada`

---

<a id="post-delivery-runs-id-accept"></a>

## `POST /delivery/runs/{id}/accept`

**Aceptar una ruta**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Reclamo atómico. Una ruta a la vez por repartidor.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [RunActionResponseDto](esquemas.md#runactionresponsedto)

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
  ],
  "message": "Ruta asignada. Carga los paquetes en el depósito escaneando sus etiquetas.",
  "skipped": 0
}
```

### Errores

- **400**: `Otro repartidor ya tomó esta ruta` · `Termina tu ruta actual antes de tomar otra`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva` · `Las rutas son para repartidores estándar` · `La ruta es de otra zona de reparto`
- **404**: `Ruta no encontrada`

---

<a id="post-delivery-runs-id-start"></a>

## `POST /delivery/runs/{id}/start`

**Iniciar la ruta**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Entrega: debe tener al menos un envío cargado; los no cargados salen de la ruta. Recojo: avisa a las tiendas.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [RunActionResponseDto](esquemas.md#runactionresponsedto)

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
  ],
  "message": "Ruta asignada. Carga los paquetes en el depósito escaneando sus etiquetas.",
  "skipped": 0
}
```

### Errores

- **400**: `La ruta ya fue iniciada o terminó` · `Carga al menos un paquete antes de salir (escanea su etiqueta en el depósito)`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Esta ruta no es tuya`

---

<a id="post-delivery-runs-id-stops-stopid-arrived"></a>

## `POST /delivery/runs/{id}/stops/{stopId}/arrived`

**Botón "Llegué" (si el GPS falla): avisa a la tienda o al comprador**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |
| `stopId` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [RunActionResponseDto](esquemas.md#runactionresponsedto)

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
  ],
  "message": "Ruta asignada. Carga los paquetes en el depósito escaneando sus etiquetas.",
  "skipped": 0
}
```

### Errores

- **400**: `La ruta no está en curso` · `La parada ya se cerró`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Parada no encontrada`

---

<a id="post-delivery-runs-id-stops-stopid-fail"></a>

## `POST /delivery/runs/{id}/stops/{stopId}/fail`

**Recojo fallido en una tienda**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Los pedidos no recogidos vuelven al pool de la próxima generación. Para una entrega fallida usa POST /delivery/shipments/:id/fail.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |
| `stopId` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

Ejemplo:

```json
{
  "reason": "Tienda cerrada"
}
```

### Respuesta `201`

Tipo: [RunActionResponseDto](esquemas.md#runactionresponsedto)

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
  ],
  "message": "Ruta asignada. Carga los paquetes en el depósito escaneando sus etiquetas.",
  "skipped": 0
}
```

### Errores

- **400**: `Para una entrega fallida usa POST /delivery/shipments/:id/fail` · `La parada ya se cerró` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Parada no encontrada`

---

<a id="post-delivery-location"></a>

## `POST /delivery/location`

**Enviar mi ubicación (respaldo HTTP / lote sin señal)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Lo normal es el evento de socket `riderLocation` cada 5-10 s. Solo se acepta con una ruta activa. Puntos viejos o saltos imposibles se descartan.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `points` | [LocationPointDto](esquemas.md#locationpointdto)[] | sí | Hasta 100 puntos (lo acumulado sin señal) |

Ejemplo:

```json
{
  "points": [
    {
      "lat": -16.5003,
      "lng": -68.1301,
      "accuracy": 8,
      "heading": 90,
      "speed": 6.2,
      "ts": 1791915699373
    }
  ]
}
```

### Respuesta `201`

Tipo: [LocationIngestResponseDto](esquemas.md#locationingestresponsedto)

```json
{
  "accepted": 3,
  "reason": "Sin ruta activa: no se comparte la ubicación"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor`
