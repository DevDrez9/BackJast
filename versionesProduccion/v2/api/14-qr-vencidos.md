# QR vencidos (usuario)

Reportar el pago de un QR que venció sin confirmarse.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/payment-intents/me/last-expired`](#get-payment-intents-me-last-expired) | JWT (cualquier rol) | Mi último QR vencido (compra o destacado) |
| `POST` | [`/payment-intents/{id}/report-payment`](#post-payment-intents-id-report-payment) | JWT (cualquier rol) | Reportar que pagué un QR que ya venció |

---

<a id="get-payment-intents-me-last-expired"></a>

## `GET /payment-intents/me/last-expired`

**Mi último QR vencido (compra o destacado)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Devuelve el último PaymentIntent vencido o cancelado del usuario y si todavía puede reportar que lo pagó (`canReport`, con `reason` si no). Se puede reportar hasta 7 días después del vencimiento.

### Respuesta `200`

```json
{
  "intent": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "purpose": "CHECKOUT",
    "status": "EXPIRED",
    "totalAmount": "265",
    "qrExpiresAt": "2026-10-02T15:00:00.000Z",
    "createdAt": "2026-10-02T15:00:00.000Z",
    "orders": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "quantity": 1,
        "product": {
          "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
          "title": "Polera oversize",
          "imageUrls": []
        }
      }
    ]
  },
  "canReport": true,
  "reason": null
}
```

Sin QR vencidos: `{ "intent": null, "canReport": false, "reason": "No tienes pagos vencidos" }`.

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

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
