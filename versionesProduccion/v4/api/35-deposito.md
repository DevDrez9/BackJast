# Depósito (operador)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/warehouse/me`](#get-warehouse-me) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Mi depósito |
| `GET` | [`/warehouse/inventory`](#get-warehouse-inventory) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Inventario por estante (envío) y próximo paso |
| `GET` | [`/warehouse/discrepancies`](#get-warehouse-discrepancies) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Faltantes: recogidos que no llegaron y transportes atrasados |
| `POST` | [`/warehouse/receive`](#post-warehouse-receive) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Recepción manual de un paquete (sin QR) |
| `POST` | [`/warehouse/shipments/{id}/dispatch`](#post-warehouse-shipments-id-dispatch) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Despachar al transporte interciudad |
| `POST` | [`/warehouse/runs/generate`](#post-warehouse-runs-generate) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Generar rutas ahora (por zona) |
| `GET` | [`/warehouse/runs`](#get-warehouse-runs) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Rutas del depósito |

---

<a id="get-warehouse-me"></a>

## `GET /warehouse/me`

**Mi depósito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `WAREHOUSE_OPERATOR` o `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `warehouseId` | query | string | no | Solo admin: depósito a consultar |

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

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres operador de un depósito activo`

---

<a id="get-warehouse-inventory"></a>

## `GET /warehouse/inventory`

**Inventario por estante (envío) y próximo paso**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `WAREHOUSE_OPERATOR` o `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `warehouseId` | query | string | no | Solo admin: depósito a consultar |

### Respuesta `200`

Tipo: [WarehouseInventoryDto](esquemas.md#warehouseinventorydto)

```json
{
  "warehouse": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "LPZ",
    "name": "Depósito La Paz"
  },
  "zones": [
    {
      "zone": {},
      "shipments": 4,
      "packages": 9
    }
  ],
  "shipments": [
    {
      "shipment": {},
      "shelfCode": "LPZ-SOP-1A2B3C",
      "packages": [
        {}
      ],
      "nextStep": "DELIVERY_RUN"
    }
  ],
  "packages": 9
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres operador de un depósito activo`

---

<a id="get-warehouse-discrepancies"></a>

## `GET /warehouse/discrepancies`

**Faltantes: recogidos que no llegaron y transportes atrasados**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `WAREHOUSE_OPERATOR` o `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `warehouseId` | query | string | no | Solo admin: depósito a consultar |

### Respuesta `200`

Tipo: [WarehouseDiscrepanciesDto](esquemas.md#warehousediscrepanciesdto)

```json
{
  "warehouse": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "LPZ"
  },
  "notReceived": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "pickedUpAt": "2026-10-14T18:00:00.000Z",
      "product": {},
      "pickupStop": {
        "runId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "run": {
          "rider": {
            "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
            "user": {
              "displayName": "Carlos Mamani",
              "phone": "70000000"
            }
          }
        }
      }
    }
  ],
  "carrierLate": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "dispatchedAt": "2026-10-14T18:00:00.000Z",
      "estimatedDays": 2,
      "carrierName": "Trans Copacabana",
      "carrierTrackingCode": null
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres operador de un depósito activo`

---

<a id="post-warehouse-receive"></a>

## `POST /warehouse/receive`

**Recepción manual de un paquete (sin QR)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `WAREHOUSE_OPERATOR` o `ADMIN`.

Lo normal es escanear la etiqueta con POST /handoffs/scan. Asigna el estante; con todos los paquetes del envío, el envío queda consolidado.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `warehouseId` | query | string | no | Solo admin: depósito a consultar |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `orderId` | string | sí | Recepción manual (sin escanear) por id de orden |

Ejemplo:

```json
{
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `201`

Tipo: [WarehouseReceiveResponseDto](esquemas.md#warehousereceiveresponsedto)

```json
{
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "shelfCode": "LPZ-SOP-1A2B3C",
  "zone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "deliveryStatus": "AT_WAREHOUSE",
  "shipmentConsolidated": false,
  "message": "Paquete recibido. Guárdalo en el estante LPZ-SOP-1A2B3C"
}
```

### Errores

- **400**: `Este paquete no corresponde a este depósito o no está en camino aquí` · `La orden no está pagada o está en disputa` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres operador de un depósito activo`
- **404**: `Orden no encontrada`

---

<a id="post-warehouse-shipments-id-dispatch"></a>

## `POST /warehouse/shipments/{id}/dispatch`

**Despachar al transporte interciudad**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `WAREHOUSE_OPERATOR` o `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `carrierName` | string | sí |  |
| `carrierTrackingCode` | string | no |  |
| `carrierReceiptUrl` | string | no |  |

Ejemplo:

```json
{
  "carrierName": "Trans Copacabana",
  "carrierTrackingCode": "GUIA-123",
  "carrierReceiptUrl": "https://storage/.../guia.jpg"
}
```

### Respuesta `201`

Tipo: [WarehouseDispatchResponseDto](esquemas.md#warehousedispatchresponsedto)

```json
{
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "status": "WITH_CARRIER",
  "message": "Envío despachado al transporte"
}
```

### Errores

- **400**: `Solo los envíos interciudad se despachan por transporte` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres operador de un depósito activo` · `El envío no sale de este depósito`
- **404**: `Envío no encontrado`

---

<a id="post-warehouse-runs-generate"></a>

## `POST /warehouse/runs/generate`

**Generar rutas ahora (por zona)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `WAREHOUSE_OPERATOR` o `ADMIN`.

RECOJO en la mañana (`routeWindowStart`–`routeCutoff`, 08:00–13:00): rutas depósito → tiendas → depósito. En el corte se genera sola la última ronda. ENTREGA en la tarde (`deliveryWindowStart`–`deliveryWindowEnd`, 14:00–19:00): al empezar el reparto se generan solas; el operador puede generar más durante la tarde. Las paradas se agrupan por ZONA (una o más rutas por zona) y las entregas se ordenan para llegar dentro del horario de recepción de cada comprador. Sin `types` se generan los tipos que estén en horario. `skipped.outsideReceptionWindow` = envíos cuyo horario ya pasó (salen el próximo reparto).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `force` | query | boolean | no | Solo admin: generar fuera del horario |
| `warehouseId` | query | any | no | Solo admin: depósito a generar |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `types` | `PICKUP` \| `DELIVERY` \| `PRIORITY`[] | no | PICKUP solo en la mañana, DELIVERY solo en la tarde. Por defecto: los que estén en horario |

Ejemplo:

```json
{
  "types": [
    "PICKUP"
  ]
}
```

### Respuesta `201`

Tipo: [RunGenerationResultDto](esquemas.md#rungenerationresultdto)

```json
{
  "warehouseId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "serviceDate": "2026-10-14",
  "provider": "LOCAL",
  "pickupRuns": 2,
  "deliveryRuns": 0,
  "pickupStops": 9,
  "deliveryStops": 0,
  "zones": [
    {
      "zoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "runs": 1,
      "stops": 6
    }
  ],
  "skipped": {
    "storesWithoutLocation": [],
    "shipmentsWithoutLocation": [],
    "outsideReceptionWindow": []
  },
  "message": "2 ruta(s) de recojo generadas"
}
```

### Errores

- **400**: `Las rutas de recojo se generan en la mañana: días hábiles de 08:00 a 13:00 (hora de Bolivia). Lo pendiente sale en el corte o el próximo día hábil.` · `Las rutas de entrega se generan en la tarde: días hábiles de 14:00 a 19:00 (hora de Bolivia).` · `Fuera de horario: el recojo se rutea en días hábiles de 08:00 a 13:00 y el reparto de 14:00 a 19:00 (hora de Bolivia).` · `Ya se están generando rutas para este depósito, espera un momento` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres operador de un depósito activo`

---

<a id="get-warehouse-runs"></a>

## `GET /warehouse/runs`

**Rutas del depósito**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `WAREHOUSE_OPERATOR` o `ADMIN`.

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
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres operador de un depósito activo`
