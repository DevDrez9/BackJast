# Admin: verificación de pagos

Verificación manual de pagos de QR vencidos.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/payment-intents/{id}`](#get-admin-payment-intents-id) | JWT y rol `ADMIN` | Detalle de un pago (QR) para verificarlo |
| `POST` | [`/admin/payment-intents/{id}/verify`](#post-admin-payment-intents-id-verify) | JWT y rol `ADMIN` | Verificación manual: el pago SÍ entró en la pasarela |
| `POST` | [`/admin/payment-intents/{id}/reject-report`](#post-admin-payment-intents-id-reject-report) | JWT y rol `ADMIN` | Rechazar el reporte: el pago NO está en la pasarela |

---

<a id="get-admin-payment-intents-id"></a>

## `GET /admin/payment-intents/{id}`

**Detalle de un pago (QR) para verificarlo**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Órdenes, stock actual, destacado, logs de pago y reportes del usuario. `canRecover` indica si un pago verificado ahora recuperaría la compra.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [AdminPaymentIntentDetailDto](esquemas.md#adminpaymentintentdetaildto)

```json
{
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
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "providerRef": "BNB-889211",
  "buyer": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "user": {
      "email": "user@market.com",
      "phone": "+59177777777"
    }
  },
  "seller": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "storeName": "Tienda Don Pepe"
  },
  "orders": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "quantity": 1,
      "totalAmount": "200",
      "paymentStatus": "REFUNDED",
      "product": {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "title": "Polera",
        "stockAvailable": 3,
        "status": "ACTIVE"
      }
    }
  ],
  "featuredPlacement": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "target": "STORE",
    "status": "SCHEDULED",
    "days": 7,
    "startsAt": "2026-09-30T14:00:00.000Z",
    "endsAt": "2026-09-30T14:00:00.000Z"
  },
  "paymentLogs": [
    {
      "eventType": "PAYMENT_RECEIVED",
      "amount": "225",
      "providerRef": "BNB-889211",
      "createdAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "reports": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "creatorId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "supportAgentId": null,
      "entityType": "ORDER",
      "relatedEntityId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "reason": "El producto llegó dañado",
      "status": "OPEN",
      "imageUrls": [],
      "resolutionAction": "REFUND_BUYER",
      "resolutionNote": "Se devolvió el total al comprador",
      "refundedAmount": "150.5",
      "resolvedAt": null,
      "reference": "BNB-889211",
      "receiptUrl": null,
      "note": null,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null
    }
  ],
  "canRecover": true,
  "recoveryHours": 48
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Pago no encontrado`

---

<a id="post-admin-payment-intents-id-verify"></a>

## `POST /admin/payment-intents/{id}/verify`

**Verificación manual: el pago SÍ entró en la pasarela**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

El admin comprobó el pago en la pasarela. Si el QR seguía vigente (webhook perdido) se confirma normal (`CONFIRMED`). Si venció hace menos de 48 h y los productos siguen disponibles se recupera la compra (`RECOVERED`); si no, o con `refundOnly`, se devuelve el dinero (`REFUNDED` / `REFUND_FAILED`). Cierra los reportes abiertos. Idempotente por referencia.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reference` | string | sí | Referencia del pago tal como figura en la pasarela |
| `amount` | number | sí | Monto que muestra la pasarela (Bs) |
| `note` | string | no |  |
| `refundOnly` | boolean | no | true = no recuperar la compra: devolver el dinero directamente — por defecto `false` |

Ejemplo:

```json
{
  "reference": "BNB-889211",
  "amount": 265,
  "note": "Verificado en el panel de la pasarela",
  "refundOnly": true
}
```

### Respuesta `201`

Tipo: [VerifyPaymentResponseDto](esquemas.md#verifypaymentresponsedto)

```json
{
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "result": "RECOVERED",
  "message": "Pago verificado: la compra vencida se recuperó",
  "intent": {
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
  }
}
```

### Errores

- **400**: `Indica la referencia del pago en la pasarela` · `El monto no coincide con el total del QR ({total})` · `El QR todavía está vigente: para devolver primero debe vencer o cancelarse` · `Este pago ya fue confirmado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Pago no encontrado`

---

<a id="post-admin-payment-intents-id-reject-report"></a>

## `POST /admin/payment-intents/{id}/reject-report`

**Rechazar el reporte: el pago NO está en la pasarela**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Cierra los tickets PAYMENT abiertos del QR y avisa al usuario con el motivo.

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
  "reason": "No hay ningún pago con esa referencia en la pasarela"
}
```

### Respuesta `201`

Tipo: [RejectReportResponseDto](esquemas.md#rejectreportresponsedto)

```json
{
  "message": "Reporte rechazado",
  "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "closedTickets": 1
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `No hay reportes abiertos para este pago`
