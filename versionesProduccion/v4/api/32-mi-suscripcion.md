# Mi suscripción (tienda)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/stores/me/subscription`](#get-stores-me-subscription) | JWT y rol `SELLER` | Mi plan |
| `POST` | [`/stores/me/subscription`](#post-stores-me-subscription) | JWT y rol `SELLER` | Elegir un plan |
| `PATCH` | [`/stores/me/subscription`](#patch-stores-me-subscription) | JWT y rol `SELLER` | Renovación automática / cancelar al fin del período |
| `POST` | [`/stores/me/subscription/renew`](#post-stores-me-subscription-renew) | JWT y rol `SELLER` | Renovar mi plan |
| `DELETE` | [`/stores/me/subscription/pending`](#delete-stores-me-subscription-pending) | JWT y rol `SELLER` | Cancelar el pago de plan pendiente |

---

<a id="get-stores-me-subscription"></a>

## `GET /stores/me/subscription`

**Mi plan**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

`terms`: plan vigente, comisión que se aplica a las ventas nuevas y límites. `current`: suscripción ACTIVE/GRACE (con `renewalPayment` si hay QR de renovación vivo). `pending`: suscripción esperando pago con su QR.

### Respuesta `200`

Tipo: [MySubscriptionDto](esquemas.md#mysubscriptiondto)

```json
{
  "terms": {
    "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "planCode": "PRO",
    "planName": "Tienda Pro",
    "commissionPercentage": "3",
    "salesLimitPerPeriod": 50,
    "activeProductsLimit": null,
    "subscriptionId": null,
    "subscriptionStatus": "ACTIVE",
    "billingPeriod": "ANNUAL"
  },
  "benefits": [
    {
      "code": "FEATURED_EVERY_SALES",
      "label": "1 producto destacado gratis (7 días) cada 100 ventas",
      "comingSoon": false
    }
  ],
  "current": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "planOptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "status": "ACTIVE",
    "billingPeriod": "ANNUAL",
    "priceSnapshot": "490",
    "commissionSnapshot": "3",
    "currentPeriodStart": null,
    "currentPeriodEnd": null,
    "graceEndsAt": null,
    "autoRenew": true,
    "cancelAtPeriodEnd": false,
    "scheduledPlanOptionId": null,
    "assignedById": null,
    "note": null,
    "renewalNotice7dAt": null,
    "renewalNotice1dAt": null,
    "cancelledAt": null,
    "createdAt": "2026-10-14T18:00:00.000Z",
    "updatedAt": "2026-10-14T18:00:00.000Z",
    "plan": {},
    "planOption": {},
    "scheduledPlanOption": {},
    "renewalPayment": {}
  },
  "pending": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "planOptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "status": "ACTIVE",
    "billingPeriod": "ANNUAL",
    "priceSnapshot": "490",
    "commissionSnapshot": "3",
    "currentPeriodStart": null,
    "currentPeriodEnd": null,
    "graceEndsAt": null,
    "autoRenew": true,
    "cancelAtPeriodEnd": false,
    "scheduledPlanOptionId": null,
    "assignedById": null,
    "note": null,
    "renewalNotice7dAt": null,
    "renewalNotice1dAt": null,
    "cancelledAt": null,
    "createdAt": "2026-10-14T18:00:00.000Z",
    "updatedAt": "2026-10-14T18:00:00.000Z",
    "plan": {},
    "planOption": {},
    "scheduledPlanOption": {},
    "payment": {}
  }
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Perfil de vendedor no encontrado`

---

<a id="post-stores-me-subscription"></a>

## `POST /stores/me/subscription`

**Elegir un plan**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Opción paga: devuelve el QR (`payment.qrData`); al pagarse el plan queda activo con su comisión. Subir de plan es inmediato (sin prorrateo). Bajar de plan se programa para el fin del período. Opción NONE: cambia el plan al instante (o al fin del período si hay una suscripción paga).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `planOptionId` | string | sí | Opción del plan (GET /plans → options[].id) |

Ejemplo:

```json
{
  "planOptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `201`

Tipo: [SubscribeResponseDto](esquemas.md#subscriberesponsedto)

```json
{
  "message": "Pendiente de pago. Escanea el QR.",
  "scheduled": false,
  "subscriptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "payment": {
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "amount": "490",
    "status": "AWAITING_PAYMENT",
    "qrData": {}
  },
  "subscription": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "planOptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "status": "ACTIVE",
    "billingPeriod": "ANNUAL",
    "priceSnapshot": "490",
    "commissionSnapshot": "3",
    "currentPeriodStart": null,
    "currentPeriodEnd": null,
    "graceEndsAt": null,
    "autoRenew": true,
    "cancelAtPeriodEnd": false,
    "scheduledPlanOptionId": null,
    "assignedById": null,
    "note": null,
    "renewalNotice7dAt": null,
    "renewalNotice1dAt": null,
    "cancelledAt": null,
    "createdAt": "2026-10-14T18:00:00.000Z",
    "updatedAt": "2026-10-14T18:00:00.000Z",
    "plan": {},
    "planOption": {},
    "scheduledPlanOption": {}
  }
}
```

### Errores

- **400**: `Ya tienes esta suscripción. Para extenderla usa "Renovar".` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Perfil de vendedor no encontrado`
- **404**: `Opción de plan no disponible`

---

<a id="patch-stores-me-subscription"></a>

## `PATCH /stores/me/subscription`

**Renovación automática / cancelar al fin del período**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `autoRenew` | boolean | no | Recordar y generar la renovación al vencer |
| `cancelAtPeriodEnd` | boolean | no | true = no renovar: al terminar el período pasa al plan de respaldo |

Ejemplo:

```json
{
  "autoRenew": true,
  "cancelAtPeriodEnd": true
}
```

### Respuesta `200`

Tipo: [SellerSubscriptionDto](esquemas.md#sellersubscriptiondto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "planOptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "status": "ACTIVE",
  "billingPeriod": "ANNUAL",
  "priceSnapshot": "490",
  "commissionSnapshot": "3",
  "currentPeriodStart": null,
  "currentPeriodEnd": null,
  "graceEndsAt": null,
  "autoRenew": true,
  "cancelAtPeriodEnd": false,
  "scheduledPlanOptionId": null,
  "assignedById": null,
  "note": null,
  "renewalNotice7dAt": null,
  "renewalNotice1dAt": null,
  "cancelledAt": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "plan": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "PARTICULAR",
    "name": "Particular",
    "salesLimitPerPeriod": 50,
    "activeProductsLimit": null
  },
  "planOption": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "billingPeriod": "ANNUAL",
    "price": "490",
    "commissionPercentage": "3",
    "isActive": true
  },
  "scheduledPlanOption": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "billingPeriod": "ANNUAL",
    "price": "490",
    "commissionPercentage": "3",
    "isActive": true,
    "plan": {}
  }
}
```

### Errores

- **400**: `No tienes una suscripción vigente` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-stores-me-subscription-renew"></a>

## `POST /stores/me/subscription/renew`

**Renovar mi plan**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

QR para extender la suscripción. El período nuevo empieza al terminar el actual (no se pierden días).

### Respuesta `201`

Tipo: [RenewSubscriptionResponseDto](esquemas.md#renewsubscriptionresponsedto)

```json
{
  "message": "Renovación pendiente de pago. Escanea el QR.",
  "subscriptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "payment": {
    "paymentIntentId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "amount": "490",
    "status": "AWAITING_PAYMENT",
    "qrData": {
      "qrImageBase64": "iVBORw0KGgoAAAANSUhEUgAA...",
      "expirationDate": "2026-09-30T14:15:00.000Z"
    }
  }
}
```

### Errores

- **400**: `No tienes una suscripción para renovar` · `Este plan ya no se ofrece. Elige otro plan.` · `Tienes un cambio de plan programado: elige el plan nuevo para pagarlo`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Perfil de vendedor no encontrado`

---

<a id="delete-stores-me-subscription-pending"></a>

## `DELETE /stores/me/subscription/pending`

**Cancelar el pago de plan pendiente**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Pago de plan cancelado"
}
```

### Errores

- **400**: `No tienes un pago de plan pendiente`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
