# Liquidaciones al vendedor

Liquidaciones al vendedor.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/payments/my-payouts`](#get-payments-my-payouts) | JWT y rol `SELLER` | Mis liquidaciones (payouts) |

---

<a id="get-payments-my-payouts"></a>

## `GET /payments/my-payouts`

**Mis liquidaciones (payouts)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Eventos PAYOUT_INITIATED (monto neto = total − comisión del plan), PAYOUT_COMPLETED y PAYOUT_FAILED de las órdenes del vendedor, más recientes primero.

### Respuesta `200`

Tipo: [PayoutLogDto](esquemas.md#payoutlogdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": null,
    "subscriptionPlanId": null,
    "eventType": "PAYOUT_COMPLETED",
    "amount": "10450.95",
    "providerRef": "BNB-REF-0001",
    "idempotencyKey": "payout-<orderId>",
    "rawPayload": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "order": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "totalAmount": "11001"
    }
  }
]
```

### Errores

- **400**: `Perfil de vendedor no encontrado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
