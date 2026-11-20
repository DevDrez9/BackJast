# Admin: planes y suscripciones

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/plans`](#get-admin-plans) | JWT y rol `ADMIN` | Todos los planes (incluye opciones inactivas) |
| `POST` | [`/admin/plans`](#post-admin-plans) | JWT y rol `ADMIN` | Crear plan |
| `GET` | [`/admin/plans/subscriptions`](#get-admin-plans-subscriptions) | JWT y rol `ADMIN` | Suscripciones de las tiendas (filtros: estado, vencen antes de, tienda) |
| `GET` | [`/admin/plans/revenue`](#get-admin-plans-revenue) | JWT y rol `ADMIN` | Ingresos por suscripciones por plan |
| `POST` | [`/admin/plans/sellers/{sellerId}/assign`](#post-admin-plans-sellers-sellerid-assign) | JWT y rol `ADMIN` | Asignar un plan a una tienda |
| `GET` | [`/admin/plans/{id}`](#get-admin-plans-id) | JWT y rol `ADMIN` | Detalle de un plan |
| `PATCH` | [`/admin/plans/{id}`](#patch-admin-plans-id) | JWT y rol `ADMIN` | Editar plan (límites, visibilidad, respaldo, por defecto) |
| `DELETE` | [`/admin/plans/{id}`](#delete-admin-plans-id) | JWT y rol `ADMIN` | Eliminar plan (baja lógica) |
| `POST` | [`/admin/plans/{id}/options`](#post-admin-plans-id-options) | JWT y rol `ADMIN` | Agregar o cambiar la opción de un período |
| `DELETE` | [`/admin/plans/{id}/options/{optionId}`](#delete-admin-plans-id-options-optionid) | JWT y rol `ADMIN` | Desactivar una opción |

---

<a id="get-admin-plans"></a>

## `GET /admin/plans`

**Todos los planes (incluye opciones inactivas)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Respuesta `200`

Tipo: [AdminPlanDto](esquemas.md#adminplandto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "PRO",
    "name": "Tienda Pro",
    "description": null,
    "isActive": true,
    "isPublic": true,
    "isDefault": false,
    "salesLimitPerPeriod": 50,
    "activeProductsLimit": null,
    "fallbackPlanId": null,
    "hasEarningsReport": true,
    "hasLivesWithoutVerification": false,
    "featuredEverySales": 100,
    "featuredRewardDays": 7,
    "sortOrder": 0,
    "options": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "billingPeriod": "MONTHLY",
        "price": "49",
        "commissionPercentage": "4",
        "isActive": true,
        "createdAt": "2026-09-30T14:00:00.000Z",
        "updatedAt": "2026-09-30T14:00:00.000Z"
      }
    ],
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "benefits": [
      {
        "code": "FEATURED_EVERY_SALES",
        "label": "1 producto destacado gratis (7 días) cada 100 ventas",
        "comingSoon": false
      }
    ],
    "fallbackPlan": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "code": "PARTICULAR",
      "name": "Particular"
    },
    "_count": {
      "sellers": 25
    }
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-plans"></a>

## `POST /admin/plans`

**Crear plan**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Ejemplos: solo comisión alta → `options:[{NONE,0,12}]`; mensual + comisión → `[{MONTHLY,49,6}]`; anual con comisión más baja → `[{MONTHLY,49,6},{ANNUAL,490,3}]`; solo suscripción → comisión 0. `fallbackPlanId` = plan al que cae la tienda al vencer (debe tener NONE).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `code` | string | sí | Código estable en mayúsculas (A-Z, 0-9, _). |
| `name` | string | sí |  |
| `description` | string | no |  |
| `isPublic` | boolean | no | false = solo lo asigna el admin — por defecto `true` |
| `isDefault` | boolean | no | Plan de toda tienda sin suscripción. Debe tener una opción NONE. — por defecto `false` |
| `salesLimitPerPeriod` | object | no | Ventas por mes (null = sin límite) — puede ser `null` |
| `activeProductsLimit` | object | no | Productos activos (null = sin límite) — puede ser `null` |
| `hasEarningsReport` | boolean | no | Beneficio: reporte de ganancias (GET /stores/me/earnings) — por defecto `false` |
| `hasLivesWithoutVerification` | boolean | no | Beneficio PRÓXIMAMENTE: acceso a lives sin verificación (solo se muestra) — por defecto `false` |
| `featuredEverySales` | object | no | Beneficio: 1 producto destacado gratis cada N ventas concretadas (null = sin el beneficio) — puede ser `null` |
| `featuredRewardDays` | integer | no | Días de destacado de cada premio — por defecto `7` |
| `fallbackPlanId` | object | no | Plan al que pasa la tienda cuando vence la suscripción (debe tener opción NONE). null = plan por defecto. — puede ser `null` |
| `sortOrder` | integer | no |  |
| `options` | [PlanOptionInputDto](esquemas.md#planoptioninputdto)[] | sí | Una opción por período (NONE, MONTHLY, ANNUAL). |

Ejemplo:

```json
{
  "code": "PRO",
  "name": "Tienda Pro",
  "description": "Más ventas al mes y comisión más baja pagando anual",
  "isPublic": true,
  "isDefault": true,
  "salesLimitPerPeriod": 50,
  "activeProductsLimit": 100,
  "hasEarningsReport": true,
  "hasLivesWithoutVerification": true,
  "featuredEverySales": 100,
  "featuredRewardDays": 7,
  "fallbackPlanId": {},
  "sortOrder": 10,
  "options": [
    {
      "billingPeriod": "MONTHLY",
      "price": 49,
      "commissionPercentage": 4
    }
  ]
}
```

### Respuesta `201`

Tipo: [SubscriptionPlanEntity](esquemas.md#subscriptionplanentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "PRO",
  "name": "Tienda Pro",
  "description": null,
  "isActive": true,
  "isPublic": true,
  "isDefault": false,
  "salesLimitPerPeriod": 50,
  "activeProductsLimit": null,
  "fallbackPlanId": null,
  "hasEarningsReport": true,
  "hasLivesWithoutVerification": false,
  "featuredEverySales": 100,
  "featuredRewardDays": 7,
  "sortOrder": 0,
  "options": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "billingPeriod": "MONTHLY",
      "price": "49",
      "commissionPercentage": "4",
      "isActive": true,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `La opción NONE (solo comisión) debe tener precio 0` · `Una opción MONTHLY o ANNUAL debe tener precio mayor a 0` · `Solo puede haber una opción por período` · `El plan por defecto debe tener una opción NONE (solo comisión)` · `El plan de respaldo debe tener una opción NONE (solo comisión)` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **409**: `Ya existe un plan con ese código`

---

<a id="get-admin-plans-subscriptions"></a>

## `GET /admin/plans/subscriptions`

**Suscripciones de las tiendas (filtros: estado, vencen antes de, tienda)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `PENDING_PAYMENT` \| `ACTIVE` \| `GRACE` \| `EXPIRED` \| `CANCELLED` | no |  |
| `expiringBefore` | query | string | no | Solo las que vencen antes de esta fecha |
| `sellerId` | query | string | no |  |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [AdminSubscriptionPageDto](esquemas.md#adminsubscriptionpagedto)

```json
{
  "items": [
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
      "plan": {},
      "planOption": {},
      "scheduledPlanOption": {},
      "seller": {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "storeName": "Tienda Don Pepe"
      }
    }
  ],
  "total": 40,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-admin-plans-revenue"></a>

## `GET /admin/plans/revenue`

**Ingresos por suscripciones por plan**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `from` | query | string | sí |  |
| `to` | query | string | sí |  |

### Respuesta `200`

Tipo: [PlanRevenueDto](esquemas.md#planrevenuedto)

```json
{
  "from": "2026-10-01",
  "to": "2026-10-31",
  "total": "5880.00",
  "byPlan": [
    {
      "plan": {},
      "payments": 12,
      "amount": "5880.00"
    }
  ]
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-plans-sellers-sellerid-assign"></a>

## `POST /admin/plans/sellers/{sellerId}/assign`

**Asignar un plan a una tienda**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

`charge=true` genera el QR para que la tienda pague; `charge=false` la activa sin cobro con `periodStart`/`periodEnd` (no se renueva sola).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `sellerId` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `planOptionId` | string | sí |  |
| `charge` | boolean | no | true = genera el QR para que la tienda pague; false = se activa sin cobro — por defecto `false` |
| `periodStart` | string | no | Inicio (sin cobro). Por defecto ahora. |
| `periodEnd` | string | no | Fin (sin cobro). Por defecto inicio + período de la opción. |
| `note` | string | no |  |

Ejemplo:

```json
{
  "planOptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "charge": true,
  "periodStart": "2026-10-13T00:00:00Z",
  "periodEnd": "2027-10-13T00:00:00Z",
  "note": "Acuerdo comercial feria 2026"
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

- **400**: `La fecha de fin debe ser posterior al inicio` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Tienda no encontrada` · `Opción de plan no disponible`

---

<a id="get-admin-plans-id"></a>

## `GET /admin/plans/{id}`

**Detalle de un plan**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [AdminPlanDetailDto](esquemas.md#adminplandetaildto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "PRO",
  "name": "Tienda Pro",
  "description": null,
  "isActive": true,
  "isPublic": true,
  "isDefault": false,
  "salesLimitPerPeriod": 50,
  "activeProductsLimit": null,
  "fallbackPlanId": null,
  "hasEarningsReport": true,
  "hasLivesWithoutVerification": false,
  "featuredEverySales": 100,
  "featuredRewardDays": 7,
  "sortOrder": 0,
  "options": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "billingPeriod": "MONTHLY",
      "price": "49",
      "commissionPercentage": "4",
      "isActive": true,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "fallbackPlan": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "PARTICULAR",
    "name": "Particular"
  }
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Plan no encontrado`

---

<a id="patch-admin-plans-id"></a>

## `PATCH /admin/plans/{id}`

**Editar plan (límites, visibilidad, respaldo, por defecto)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | no |  |
| `description` | object | no |  |
| `isActive` | boolean | no |  |
| `isPublic` | boolean | no |  |
| `isDefault` | boolean | no |  |
| `salesLimitPerPeriod` | object | no | puede ser `null` |
| `activeProductsLimit` | object | no | puede ser `null` |
| `fallbackPlanId` | object | no | puede ser `null` |
| `hasEarningsReport` | boolean | no | Beneficio: reporte de ganancias |
| `hasLivesWithoutVerification` | boolean | no | Beneficio PRÓXIMAMENTE: lives sin verificación |
| `featuredEverySales` | object | no | 1 destacado gratis cada N ventas (null = quitar) — puede ser `null` |
| `featuredRewardDays` | integer | no | Días de cada premio |
| `sortOrder` | integer | no |  |

Ejemplo:

```json
{
  "name": "string",
  "description": {},
  "isActive": true,
  "isPublic": true,
  "isDefault": true,
  "salesLimitPerPeriod": {},
  "activeProductsLimit": {},
  "fallbackPlanId": {},
  "hasEarningsReport": true,
  "hasLivesWithoutVerification": true,
  "featuredEverySales": {},
  "featuredRewardDays": 0,
  "sortOrder": 0
}
```

### Respuesta `200`

Tipo: [SubscriptionPlanEntity](esquemas.md#subscriptionplanentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "PRO",
  "name": "Tienda Pro",
  "description": null,
  "isActive": true,
  "isPublic": true,
  "isDefault": false,
  "salesLimitPerPeriod": 50,
  "activeProductsLimit": null,
  "fallbackPlanId": null,
  "hasEarningsReport": true,
  "hasLivesWithoutVerification": false,
  "featuredEverySales": 100,
  "featuredRewardDays": 7,
  "sortOrder": 0,
  "options": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "billingPeriod": "MONTHLY",
      "price": "49",
      "commissionPercentage": "4",
      "isActive": true,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Plan no encontrado`

---

<a id="delete-admin-plans-id"></a>

## `DELETE /admin/plans/{id}`

**Eliminar plan (baja lógica)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Plan eliminado"
}
```

### Errores

- **400**: `No se puede eliminar el plan por defecto` · `Este plan es respaldo de otros planes`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-plans-id-options"></a>

## `POST /admin/plans/{id}/options`

**Agregar o cambiar la opción de un período**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Crea una opción nueva y desactiva la anterior del mismo período. Las suscripciones vigentes mantienen su precio y comisión hasta renovar.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `billingPeriod` | `NONE` \| `MONTHLY` \| `ANNUAL` | sí | NONE = sin suscripción (solo comisión) |
| `price` | number | sí | Precio en Bs del período. Debe ser 0 en NONE y mayor a 0 en MONTHLY/ANNUAL. |
| `commissionPercentage` | number | sí | Comisión % por venta mientras rige esta opción. 0 = solo suscripción. |

Ejemplo:

```json
{
  "billingPeriod": "MONTHLY",
  "price": 49,
  "commissionPercentage": 4
}
```

### Respuesta `201`

Tipo: [SubscriptionPlanEntity](esquemas.md#subscriptionplanentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "PRO",
  "name": "Tienda Pro",
  "description": null,
  "isActive": true,
  "isPublic": true,
  "isDefault": false,
  "salesLimitPerPeriod": 50,
  "activeProductsLimit": null,
  "fallbackPlanId": null,
  "hasEarningsReport": true,
  "hasLivesWithoutVerification": false,
  "featuredEverySales": 100,
  "featuredRewardDays": 7,
  "sortOrder": 0,
  "options": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "billingPeriod": "MONTHLY",
      "price": "49",
      "commissionPercentage": "4",
      "isActive": true,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Plan no encontrado`

---

<a id="delete-admin-plans-id-options-optionid"></a>

## `DELETE /admin/plans/{id}/options/{optionId}`

**Desactivar una opción**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |
| `optionId` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [AdminPlanDetailDto](esquemas.md#adminplandetaildto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "code": "PRO",
  "name": "Tienda Pro",
  "description": null,
  "isActive": true,
  "isPublic": true,
  "isDefault": false,
  "salesLimitPerPeriod": 50,
  "activeProductsLimit": null,
  "fallbackPlanId": null,
  "hasEarningsReport": true,
  "hasLivesWithoutVerification": false,
  "featuredEverySales": 100,
  "featuredRewardDays": 7,
  "sortOrder": 0,
  "options": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "billingPeriod": "MONTHLY",
      "price": "49",
      "commissionPercentage": "4",
      "isActive": true,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "fallbackPlan": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "PARTICULAR",
    "name": "Particular"
  }
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Plan no encontrado` · `Opción no encontrada`
