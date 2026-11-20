# Repartidor

Pool de envíos por zona, recojo, despacho interciudad y entrega con PIN.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery/available`](#get-delivery-available) | JWT y rol `DELIVERY` | Pool de envíos disponibles en mi zona de reparto |
| `GET` | [`/delivery/shipments`](#get-delivery-shipments) | JWT y rol `DELIVERY` | Mis envíos asignados |
| `GET` | [`/delivery/shipments/{id}`](#get-delivery-shipments-id) | JWT y rol `DELIVERY` | Detalle de un envío asignado |
| `POST` | [`/delivery/shipments/{id}/claim`](#post-delivery-shipments-id-claim) | JWT y rol `DELIVERY` | Tomar un envío del pool |
| `POST` | [`/delivery/orders/{orderId}/pickup`](#post-delivery-orders-orderid-pickup) | JWT y rol `DELIVERY` | Marcar una orden como recogida en su tienda |
| `POST` | [`/delivery/shipments/{id}/start`](#post-delivery-shipments-id-start) | JWT y rol `DELIVERY` | Envío local: salir rumbo al comprador (PICKED_UP → IN_TRANSIT) |
| `POST` | [`/delivery/shipments/{id}/dispatch`](#post-delivery-shipments-id-dispatch) | JWT y rol `DELIVERY` | Envío interciudad: entregar al transporte (PICKED_UP → WITH_CARRIER) |
| `POST` | [`/delivery/shipments/{id}/deliver`](#post-delivery-shipments-id-deliver) | JWT y rol `DELIVERY` | Confirmar la entrega con el PIN del comprador |
| `POST` | [`/delivery/shipments/{id}/fail`](#post-delivery-shipments-id-fail) | JWT y rol `DELIVERY` | Reportar entrega fallida |

---

<a id="get-delivery-available"></a>

## `GET /delivery/available`

**Pool de envíos disponibles en mi zona de reparto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Envíos `READY_FOR_PICKUP` que salen de la zona de reparto del repartidor (leg=PICKUP) y envíos interciudad `AT_DEST_CITY` que llegaron a su zona (leg=DROPOFF). La zona agrupa áreas metropolitanas: un repartidor de El Alto ve los envíos de La Paz y viceversa. Incluye la zona y el pin de recojo de cada tienda y la zona de entrega (`dropoffZone`); el pin, la referencia y el teléfono del comprador (`dropoff*`) y `buyerName` vienen en null hasta tomar el envío.

### Respuesta `200`

Tipo: [RiderShipmentDto](esquemas.md#ridershipmentdto)[]

```json
[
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
    "leg": "PICKUP",
    "buyerName": "Daniela Rojas",
    "orders": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "quantity": 1,
        "size": "M",
        "deliveryStatus": "READY_FOR_PICKUP",
        "paymentStatus": "HELD_IN_ESCROW",
        "readyAt": null,
        "pickedUpAt": null,
        "product": {}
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

<a id="get-delivery-shipments"></a>

## `GET /delivery/shipments`

**Mis envíos asignados**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `AT_WAREHOUSE` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | no |  |

### Respuesta `200`

Tipo: [RiderShipmentDto](esquemas.md#ridershipmentdto)[]

```json
[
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
    "leg": "PICKUP",
    "buyerName": "Daniela Rojas",
    "orders": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "quantity": 1,
        "size": "M",
        "deliveryStatus": "READY_FOR_PICKUP",
        "paymentStatus": "HELD_IN_ESCROW",
        "readyAt": null,
        "pickedUpAt": null,
        "product": {}
      }
    ]
  }
]
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva`

---

<a id="get-delivery-shipments-id"></a>

## `GET /delivery/shipments/{id}`

**Detalle de un envío asignado**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [RiderShipmentDto](esquemas.md#ridershipmentdto)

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
  "leg": "PICKUP",
  "buyerName": "Daniela Rojas",
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "size": "M",
      "deliveryStatus": "READY_FOR_PICKUP",
      "paymentStatus": "HELD_IN_ESCROW",
      "readyAt": null,
      "pickedUpAt": null,
      "product": {}
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva` · `Este envío no está asignado a ti`
- **404**: `Envío no encontrado`

---

<a id="post-delivery-shipments-id-claim"></a>

## `POST /delivery/shipments/{id}/claim`

**Tomar un envío del pool**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Reclamo atómico: si dos repartidores lo piden a la vez solo uno lo obtiene. READY_FOR_PICKUP → ASSIGNED; AT_DEST_CITY → IN_TRANSIT.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [RiderShipmentActionDto](esquemas.md#ridershipmentactiondto)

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
  "leg": "PICKUP",
  "buyerName": "Daniela Rojas",
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "size": "M",
      "deliveryStatus": "READY_FOR_PICKUP",
      "paymentStatus": "HELD_IN_ESCROW",
      "readyAt": null,
      "pickedUpAt": null,
      "product": {}
    }
  ],
  "message": "Envío asignado. Recoge cada pedido en su tienda.",
  "shipmentPickedUp": true
}
```

### Errores

- **400**: `Otro repartidor ya tomó este envío` · `Este envío no está disponible para tomar`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva` · `El envío no sale de tu zona de reparto` · `El envío no se entrega en tu zona de reparto`
- **404**: `Envío no encontrado`

---

<a id="post-delivery-orders-orderid-pickup"></a>

## `POST /delivery/orders/{orderId}/pickup`

**Marcar una orden como recogida en su tienda**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

Cuando todas las órdenes del envío están recogidas, el envío pasa a PICKED_UP.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `orderId` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [RiderShipmentActionDto](esquemas.md#ridershipmentactiondto)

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
  "leg": "PICKUP",
  "buyerName": "Daniela Rojas",
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "size": "M",
      "deliveryStatus": "READY_FOR_PICKUP",
      "paymentStatus": "HELD_IN_ESCROW",
      "readyAt": null,
      "pickedUpAt": null,
      "product": {}
    }
  ],
  "message": "Envío asignado. Recoge cada pedido en su tienda.",
  "shipmentPickedUp": true
}
```

### Errores

- **400**: `El envío no está en etapa de recojo` · `La orden no está pagada o está en disputa` · `La orden ya fue recogida o no está lista`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva` · `Este envío no está asignado a ti`
- **404**: `Orden no encontrada`

---

<a id="post-delivery-shipments-id-start"></a>

## `POST /delivery/shipments/{id}/start`

**Envío local: salir rumbo al comprador (PICKED_UP → IN_TRANSIT)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [RiderShipmentActionDto](esquemas.md#ridershipmentactiondto)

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
  "leg": "PICKUP",
  "buyerName": "Daniela Rojas",
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "size": "M",
      "deliveryStatus": "READY_FOR_PICKUP",
      "paymentStatus": "HELD_IN_ESCROW",
      "readyAt": null,
      "pickedUpAt": null,
      "product": {}
    }
  ],
  "message": "Envío asignado. Recoge cada pedido en su tienda.",
  "shipmentPickedUp": true
}
```

### Errores

- **400**: `Un envío interciudad se despacha por transporte`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva`

---

<a id="post-delivery-shipments-id-dispatch"></a>

## `POST /delivery/shipments/{id}/dispatch`

**Envío interciudad: entregar al transporte (PICKED_UP → WITH_CARRIER)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `carrierName` | string | sí |  |
| `carrierTrackingCode` | string | no |  |
| `carrierReceiptUrl` | string | no | Foto del comprobante de la encomienda |

Ejemplo:

```json
{
  "carrierName": "Trans Copacabana",
  "carrierTrackingCode": "GUIA-000123",
  "carrierReceiptUrl": "https://cdn.ejemplo.com/archivo.webp"
}
```

### Respuesta `201`

Tipo: [RiderShipmentActionDto](esquemas.md#ridershipmentactiondto)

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
  "leg": "PICKUP",
  "buyerName": "Daniela Rojas",
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "size": "M",
      "deliveryStatus": "READY_FOR_PICKUP",
      "paymentStatus": "HELD_IN_ESCROW",
      "readyAt": null,
      "pickedUpAt": null,
      "product": {}
    }
  ],
  "message": "Envío asignado. Recoge cada pedido en su tienda.",
  "shipmentPickedUp": true
}
```

### Errores

- **400**: `Solo los envíos interciudad se despachan por transporte` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva`

---

<a id="post-delivery-shipments-id-deliver"></a>

## `POST /delivery/shipments/{id}/deliver`

**Confirmar la entrega con el PIN del comprador**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

IN_TRANSIT → DELIVERED. Máximo 5 intentos de PIN. El pago al vendedor se libera 24 h después (si no hay reclamo).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `code` | string | sí | PIN de 6 dígitos que muestra la app del comprador |
| `proofPhotoUrl` | string | no | Foto de la entrega (URL de /storage) |

Ejemplo:

```json
{
  "code": "482913",
  "proofPhotoUrl": "https://cdn.ejemplo.com/archivo.webp"
}
```

### Respuesta `201`

Tipo: [DeliverShipmentResponseDto](esquemas.md#delivershipmentresponsedto)

```json
{
  "message": "Entrega confirmada",
  "shipment": {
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
  },
  "confirmationDeadline": "2026-10-01T14:00:00.000Z"
}
```

### Errores

- **400**: `PIN incorrecto. Intentos restantes: N` · `PIN bloqueado por demasiados intentos. Contacta a soporte.` · `El envío no tiene PIN de entrega` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva` · `Este envío no está asignado a ti`
- **404**: `Envío no encontrado`

---

<a id="post-delivery-shipments-id-fail"></a>

## `POST /delivery/shipments/{id}/fail`

**Reportar entrega fallida**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `DELIVERY`.

IN_TRANSIT → FAILED_DELIVERY. Las órdenes pasan a DISPUTED y se abre un ticket de soporte por orden.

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
  "reason": "El comprador no estaba en el domicilio"
}
```

### Respuesta `201`

Tipo: [RiderShipmentActionDto](esquemas.md#ridershipmentactiondto)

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
  "leg": "PICKUP",
  "buyerName": "Daniela Rojas",
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "size": "M",
      "deliveryStatus": "READY_FOR_PICKUP",
      "paymentStatus": "HELD_IN_ESCROW",
      "readyAt": null,
      "pickedUpAt": null,
      "product": {}
    }
  ],
  "message": "Envío asignado. Recoge cada pedido en su tienda.",
  "shipmentPickedUp": true
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres repartidor` · `Tu cuenta de repartidor aún no está verificada` · `Tu cuenta de repartidor está inactiva` · `Este envío no está asignado a ti`
- **404**: `Envío no encontrado`
