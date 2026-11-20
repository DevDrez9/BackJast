# QR vencidos (usuario)

Reportar el pago de un QR que venció sin confirmarse.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/payment-intents/me/last-expired`](#get-payment-intents-me-last-expired) | JWT (cualquier rol) | Mi último QR vencido (compra o destacado) |
| `GET` | [`/payment-intents/{id}`](#get-payment-intents-id) | JWT (cualquier rol) | Ver un checkout completo por su QR (pago, envíos y órdenes) |
| `POST` | [`/payment-intents/{id}/report-payment`](#post-payment-intents-id-report-payment) | JWT (cualquier rol) | Reportar que pagué un QR que ya venció |

---

<a id="get-payment-intents-me-last-expired"></a>

## `GET /payment-intents/me/last-expired`

**Mi último QR vencido (compra o destacado)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Devuelve el último PaymentIntent vencido o cancelado del usuario y si todavía puede reportar que lo pagó (`canReport`, con `reason` si no). Se puede reportar hasta 7 días después del vencimiento.

### Respuesta `200`

Tipo: [LastExpiredIntentDto](esquemas.md#lastexpiredintentdto)

```json
{
  "intent": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "purpose": "CHECKOUT",
    "status": "EXPIRED",
    "totalAmount": "225",
    "qrExpiresAt": "2026-09-30T14:00:00.000Z",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "orders": [
      {}
    ]
  },
  "canReport": true,
  "reason": null
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="get-payment-intents-id"></a>

## `GET /payment-intents/{id}`

**Ver un checkout completo por su QR (pago, envíos y órdenes)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Mismo formato que la respuesta de `POST /cart/checkout` / `POST /orders`: `{ paymentIntent, qrData, shipments, orders }`. Sirve para reabrir la pantalla de pago, hacer polling del pago (`paymentIntent.status`) y agrupar «Mis compras» por checkout. Solo el dueño del QR (comprador; en destacados, la tienda). `qrData` y `paymentIntent.qrCodeUrl` vienen solo mientras el QR se puede pagar (AWAITING_PAYMENT y no vencido); si no, `qrData` es null. Cada envío trae sus repartidores (`pickupRider` / `dropoffRider`).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [PaymentIntentDetailDto](esquemas.md#paymentintentdetaildto)

```json
{
  "paymentIntent": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "purpose": "CHECKOUT",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": null,
    "itemsAmount": "200",
    "deliveryAmount": "25",
    "serviceFeeAmount": "2",
    "totalAmount": "227",
    "refundedAmount": "0",
    "status": "AWAITING_PAYMENT",
    "qrCodeUrl": "data:image/png;base64,iVBORw0...",
    "qrExpiresAt": "2026-09-30T14:15:00.000Z",
    "paidAt": null,
    "subscriptionId": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z"
  },
  "qrData": {
    "qrImageBase64": "iVBORw0KGgoAAAANSUhEUgAA...",
    "expirationDate": "2026-09-30T14:15:00.000Z"
  },
  "shipments": [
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
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "totalAmount": "200",
      "quantity": 2,
      "size": "M",
      "commissionPercentage": "5",
      "deliveryStatus": "AWAITING_STORE",
      "paymentStatus": "AWAITING_QR",
      "confirmationDeadline": null,
      "readyAt": null,
      "readyById": null,
      "pickedUpAt": null,
      "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "shipmentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "offerId": null,
      "serviceFeeAmount": "1",
      "warehouseId": null,
      "shelfCode": "LPZ-SOP-1A2B3C",
      "receivedAtWarehouseAt": null,
      "pickupStopId": null,
      "labelVersion": 1,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null,
      "product": {}
    }
  ],
  "featuredPlacement": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "STORE",
    "status": "SCHEDULED",
    "days": 7,
    "startsAt": "2026-09-30T14:00:00.000Z",
    "endsAt": "2026-09-30T14:00:00.000Z"
  }
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `Este pago no es tuyo`
- **404**: `Pago no encontrado`

---

<a id="post-payment-intents-id-report-payment"></a>

## `POST /payment-intents/{id}/report-payment`

**Reportar que pagué un QR que ya venció**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).
- **Rate limit:** 5 solicitudes / minuto (además del global de 100 req/min por IP).

Para cuando el comprador pagó pero el QR venció sin confirmarse (la pasarela no avisó a tiempo). Solo para el ÚLTIMO QR vencido del usuario y hasta 7 días después. Crea un ticket de soporte (entityType PAYMENT); un admin verifica el pago en la pasarela y, si entró, recupera la compra (o devuelve el dinero si ya no hay stock).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reference` | string | no | Número de operación / referencia del comprobante del banco |
| `receiptUrl` | string | no | Foto del comprobante (subir antes con POST /storage/upload) |
| `note` | string | no |  |

Ejemplo:

```json
{
  "reference": "BNB-889211",
  "receiptUrl": "https://cdn.ejemplo.com/archivo.webp",
  "note": "Pagué a las 15:02 desde mi app del banco"
}
```

### Respuesta `201`

Tipo: [ReportPaymentResponseDto](esquemas.md#reportpaymentresponsedto)

```json
{
  "ticketId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "status": "OPEN"
}
```

### Errores

- **400**: `Este pago ya fue confirmado` · `El QR todavía está vigente: el pago se confirma solo en unos segundos` · `Pasaron más de 7 días desde que venció el QR. Escríbenos a soporte` · `Ya procesamos un pago para este QR` · `Ya reportaste este pago; soporte lo está revisando` · `Solo puedes reportar el pago de tu último QR vencido. Para pagos anteriores escríbenos a soporte` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `Este pago no es tuyo`
- **404**: `Pago no encontrado`
- **429**: `ThrottlerException: Too Many Requests`
