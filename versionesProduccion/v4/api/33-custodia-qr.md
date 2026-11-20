# Custodia QR: etiquetas, QR de entrega, escaneo y rastreo

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/handoffs/scan`](#post-handoffs-scan) | JWT y rol `DELIVERY` o `WAREHOUSE_OPERATOR` o `ADMIN` | Escanear un QR de custodia |
| `GET` | [`/orders/{orderId}/label`](#get-orders-orderid-label) | JWT y rol `SELLER` o `STORE_MANAGER` | Etiqueta QR del paquete (para imprimir) |
| `GET` | [`/orders/{orderId}/delivery-qr`](#get-orders-orderid-delivery-qr) | JWT (cualquier rol) | Mi QR de entrega (comprador) |
| `GET` | [`/shipments/{id}/tracking`](#get-shipments-id-tracking) | JWT (cualquier rol) | Rastreo de un envío |
| `GET` | [`/shipments/{id}/custody`](#get-shipments-id-custody) | JWT (cualquier rol) | Historial de custodia del envío |

---

<a id="post-handoffs-scan"></a>

## `POST /handoffs/scan`

**Escanear un QR de custodia**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY` o `WAREHOUSE_OPERATOR` o `ADMIN`.

Un solo endpoint; la acción depende de quién escanea y del estado:

- Repartidor + etiqueta en su recojo → `STORE_PICKUP`
- Operador del depósito + etiqueta → `WAREHOUSE_RECEIVED` (origen o destino interciudad)
- Repartidor + etiqueta de un envío de su ruta de entrega → `LOADED_FOR_DELIVERY`
- Repartidor + QR de entrega del comprador → `DELIVERED` (escrow a +24 h)

Los QR van cifrados y autenticados (AES-256-GCM); el de entrega es de un solo uso y vence en 10 min.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `code` | string | sí | Contenido del QR escaneado (etiqueta del paquete o QR de entrega del comprador) |
| `lat` | number | no |  |
| `lng` | number | no |  |
| `warehouseId` | string | no | Solo admin: depósito en el que recibe |

Ejemplo:

```json
{
  "code": "JP1.k1.AbC...",
  "lat": -16.5,
  "lng": -68.13,
  "warehouseId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `201`

Tipo: [HandoffScanResponseDto](esquemas.md#handoffscanresponsedto)

```json
{
  "action": "STORE_PICKUP",
  "runId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "stopId": "7a2b1c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  "stopDone": false,
  "message": "Pedido recogido"
}
```

### Errores

- **400**: `Código QR no reconocido` · `Código QR inválido o alterado` · `Esta etiqueta fue reemplazada: usa la etiqueta reimpresa` · `Este QR de entrega ya se usó` · `El QR de entrega venció: pide al comprador que lo actualice` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Este paquete no está asignado a ti en este momento` · `Este envío no está asignado a ti` · `Acepta la ruta antes de recoger sus paquetes`

---

<a id="get-orders-orderid-label"></a>

## `GET /orders/{orderId}/label`

**Etiqueta QR del paquete (para imprimir)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER` o `STORE_MANAGER`.

La tienda la pega al paquete al dejarlo listo. `labelSvg` es la etiqueta lista para imprimir (300×440) con la franja del COLOR y el código de la zona de entrega (`zone`): el depósito ordena los estantes y el reparto por color. `qrImageBase64` es solo el QR (PNG, negro sobre blanco). `?reprint=true` invalida la etiqueta anterior.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `orderId` | ruta | string | sí |  |
| `reprint` | query | boolean | no | true = reimprimir: la etiqueta anterior deja de valer |

### Respuesta `200`

Tipo: [PackageLabelDto](esquemas.md#packagelabeldto)

```json
{
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "labelVersion": 1,
  "code": "JP1.k1.AbC…",
  "qrImageBase64": "data:image/png;base64,iVBORw0KGgo…",
  "zone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "labelSvg": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"300\" height=\"440\">…</svg>",
  "print": {
    "storeName": "Tienda Don Pepe",
    "product": "Polera oversize",
    "quantity": 1,
    "size": null,
    "deliveryType": "STANDARD",
    "route": "Depósito LPZ",
    "zoneCode": "SOP",
    "zoneName": "Sopocachi",
    "zoneColor": "#E53935",
    "shortId": "3F1C2A9E"
  }
}
```

### Errores

- **400**: `La orden no está pagada o está en disputa`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No tienes permisos sobre esta orden`
- **404**: `Orden no encontrada`

---

<a id="get-orders-orderid-delivery-qr"></a>

## `GET /orders/{orderId}/delivery-qr`

**Mi QR de entrega (comprador)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

QR dinámico de un solo uso que el repartidor escanea al entregar. Vence en 10 min: pedir uno nuevo si venció. El PIN (GET /orders/:id/delivery-code) sigue de respaldo.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `orderId` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [DeliveryQrDto](esquemas.md#deliveryqrdto)

```json
{
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "JP1.k1.XyZ…",
  "qrImageBase64": "data:image/png;base64,iVBORw0KGgo…",
  "expiresAt": "2026-10-14T18:00:00.000Z"
}
```

### Errores

- **400**: `El QR de entrega se genera cuando tu pedido está en camino`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes permisos`
- **404**: `Orden no encontrada`

---

<a id="get-shipments-id-tracking"></a>

## `GET /shipments/{id}/tracking`

**Rastreo de un envío**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Estado, línea de tiempo de custodia, repartidor (en camino), paradas que faltan, ETA y posición en vivo cuando corresponde: el comprador la ve cuando su entrega es la siguiente parada; la tienda mientras viene a recoger. En vivo por socket: `trackShipment`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [ShipmentTrackingDto](esquemas.md#shipmenttrackingdto)

```json
{
  "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "status": "IN_TRANSIT",
  "deliveryType": "STANDARD",
  "isIntercity": false,
  "estimatedDispatchDate": null,
  "deliveredAt": null,
  "carrier": {
    "name": "Trans Copacabana",
    "trackingCode": null
  },
  "rider": {
    "displayName": "Carlos Mamani",
    "vehicleType": "MOTO",
    "licensePlate": "1234-ABC",
    "phone": "70000000"
  },
  "run": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "stopId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "stopsAway": 2,
    "etaAt": "2026-10-14T18:00:00.000Z",
    "geometry": null
  },
  "live": {
    "lat": -16.5103,
    "lng": -68.1267,
    "ts": 1760464800000,
    "heading": 90
  },
  "timeline": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "type": "WAREHOUSE_RECEIVED",
      "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "method": "QR",
      "runId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "createdAt": "2026-10-14T18:00:00.000Z",
      "warehouse": {}
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes acceso a este envío`
- **404**: `Envío no encontrado`

---

<a id="get-shipments-id-custody"></a>

## `GET /shipments/{id}/custody`

**Historial de custodia del envío**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [CustodyEventDto](esquemas.md#custodyeventdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "type": "WAREHOUSE_RECEIVED",
    "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "method": "QR",
    "runId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "createdAt": "2026-10-14T18:00:00.000Z",
    "warehouse": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "code": "LPZ",
      "name": "Depósito La Paz"
    }
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes acceso a este envío`
- **404**: `Envío no encontrado`
