# Panel de administración

Backoffice: KYC, usuarios, planes, auditoría, disputas.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/users`](#get-admin-users) | JWT y rol `ADMIN` | Listar usuarios |
| `GET` | [`/admin/kyc-pending`](#get-admin-kyc-pending) | JWT y rol `ADMIN` | Vendedores con KYC por revisar (PENDING y MANUAL_REVIEW) |
| `PATCH` | [`/admin/kyc/{sellerId}`](#patch-admin-kyc-sellerid) | JWT y rol `ADMIN` | Cambiar el estado KYC de un vendedor (aprobar / rechazar) |
| `PATCH` | [`/admin/users/{userId}/status`](#patch-admin-users-userid-status) | JWT y rol `ADMIN` | Cambiar el estado de cuenta de un usuario (banear / reactivar) |
| `PATCH` | [`/admin/users/{userId}/strikes/reset`](#patch-admin-users-userid-strikes-reset) | JWT y rol `ADMIN` | Resetear strikes del chat a 0 |
| `POST` | [`/admin/subscriptions`](#post-admin-subscriptions) | JWT y rol `ADMIN` | Crear plan de suscripción |
| `PATCH` | [`/admin/subscriptions/{id}`](#patch-admin-subscriptions-id) | JWT y rol `ADMIN` | Editar plan de suscripción |
| `GET` | [`/admin/audit-logs`](#get-admin-audit-logs) | JWT y rol `ADMIN` | Registros de auditoría |
| `PATCH` | [`/admin/orders/{orderId}/resolve-dispute`](#patch-admin-orders-orderid-resolve-dispute) | JWT y rol `ADMIN` | Resolver la disputa de una orden |

---

<a id="get-admin-users"></a>

## `GET /admin/users`

**Listar usuarios**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Más recientes primero.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `limit` | query | integer | no | Por defecto 50, máximo efectivo 200 |
| `offset` | query | integer | no |  |

### Respuesta `200`

Tipo: [AdminUserListItemDto](esquemas.md#adminuserlistitemdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "user@market.com",
    "displayName": "Daniela Rojas",
    "sellerProfile": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Tienda Don Pepe",
      "kycStatus": "PENDING"
    },
    "phone": "+59177777777",
    "roles": [
      "BUYER"
    ],
    "status": "ACTIVE",
    "strikes": 0,
    "createdAt": "2026-09-30T14:00:00.000Z"
  }
]
```

### Errores

- **400**: `Validation failed (numeric string is expected)`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-admin-kyc-pending"></a>

## `GET /admin/kyc-pending`

**Vendedores con KYC por revisar (PENDING y MANUAL_REVIEW)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Más antiguos primero. `kycPhotoUrl` es la foto a revisar. MANUAL_REVIEW = el OCR falló 3 veces. Filtrar con `?status=PENDING|MANUAL_REVIEW`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `limit` | query | integer | no | Por defecto 50, máximo efectivo 200 |
| `offset` | query | integer | no |  |
| `status` | query | `PENDING` \| `MANUAL_REVIEW` | no |  |

### Respuesta `200`

Tipo: [PendingKycItemDto](esquemas.md#pendingkycitemdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "storeName": "Tienda-4821",
    "logoUrl": null,
    "bannerUrl": null,
    "description": "Ropa urbana importada. Envíos a todo el país.",
    "storeCategoryId": null,
    "storeSubcategoryId": null,
    "department": "LA_PAZ",
    "city": "Por definir",
    "kycStatus": "UNVERIFIED",
    "kycCiNumber": null,
    "kycPhotoUrl": null,
    "kycOcrFails": 0,
    "bankName": null,
    "bankAccount": null,
    "bankCode": null,
    "accountNumber": null,
    "pickupAddress": "Calle Comercio #456, local 12",
    "pickupReference": null,
    "pickupLat": "-16.495700",
    "pickupLng": "-68.133600",
    "pickupPhone": "70000000",
    "pickupHours": "Lun a Sáb 9:00–19:00",
    "autoReplyEnabled": true,
    "autoReplyTemplate": null,
    "viewCount": 0,
    "subscriptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "user": {
      "email": "vendedor@market.com"
    }
  }
]
```

### Errores

- **400**: `Validation failed (numeric string is expected)`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-admin-kyc-sellerid"></a>

## `PATCH /admin/kyc/{sellerId}`

**Cambiar el estado KYC de un vendedor (aprobar / rechazar)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

`sellerId` = SellerProfile.id. Notifica al vendedor.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `sellerId` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |

Ejemplo:

```json
{
  "status": "APPROVED"
}
```

### Respuesta `200`

Tipo: [SellerProfileEntity](esquemas.md#sellerprofileentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "storeName": "Tienda-4821",
  "logoUrl": null,
  "bannerUrl": null,
  "description": "Ropa urbana importada. Envíos a todo el país.",
  "storeCategoryId": null,
  "storeSubcategoryId": null,
  "department": "LA_PAZ",
  "city": "Por definir",
  "kycStatus": "UNVERIFIED",
  "kycCiNumber": null,
  "kycPhotoUrl": null,
  "kycOcrFails": 0,
  "bankName": null,
  "bankAccount": null,
  "bankCode": null,
  "accountNumber": null,
  "pickupAddress": "Calle Comercio #456, local 12",
  "pickupReference": null,
  "pickupLat": "-16.495700",
  "pickupLng": "-68.133600",
  "pickupPhone": "70000000",
  "pickupHours": "Lun a Sáb 9:00–19:00",
  "autoReplyEnabled": true,
  "autoReplyTemplate": null,
  "viewCount": 0,
  "subscriptionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `Validation failed (enum string is expected)`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Vendedor no encontrado`

---

<a id="patch-admin-users-userid-status"></a>

## `PATCH /admin/users/{userId}/status`

**Cambiar el estado de cuenta de un usuario (banear / reactivar)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Invalida la caché de sesión: el usuario queda bloqueado (401) de inmediato si el estado no es ACTIVE.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `userId` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí | Cualquier valor distinto de ACTIVE bloquea el acceso (401) en ≤ 60 s |

Ejemplo:

```json
{
  "status": "BANNED"
}
```

### Respuesta `200`

Tipo: [AdminUserListItemDto](esquemas.md#adminuserlistitemdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "email": "user@market.com",
  "displayName": "Daniela Rojas",
  "sellerProfile": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "storeName": "Tienda Don Pepe",
    "kycStatus": "PENDING"
  },
  "phone": "+59177777777",
  "roles": [
    "BUYER"
  ],
  "status": "ACTIVE",
  "strikes": 0,
  "createdAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: `Validation failed (enum string is expected)`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Usuario no encontrado`

---

<a id="patch-admin-users-userid-strikes-reset"></a>

## `PATCH /admin/users/{userId}/strikes/reset`

**Resetear strikes del chat a 0**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

No reactiva la cuenta: si el usuario fue baneado por 3 strikes, además hay que usar PATCH /admin/users/:userId/status con ACTIVE.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `userId` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [AdminUserListItemDto](esquemas.md#adminuserlistitemdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "email": "user@market.com",
  "displayName": "Daniela Rojas",
  "sellerProfile": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "storeName": "Tienda Don Pepe",
    "kycStatus": "PENDING"
  },
  "phone": "+59177777777",
  "roles": [
    "BUYER"
  ],
  "status": "ACTIVE",
  "strikes": 0,
  "createdAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Usuario no encontrado`

---

<a id="post-admin-subscriptions"></a>

## `POST /admin/subscriptions`

**Crear plan de suscripción**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí |  |
| `salesLimitPerPeriod` | integer | sí | Ventas pagadas permitidas por mes calendario |
| `activeProductsLimit` | integer | no | Productos ACTIVE simultáneos. Omitir = ilimitado |
| `commissionPercentage` | number | sí | Comisión de la plataforma sobre cada venta (0–100) |
| `monthlyCost` | number | sí | Bs/mes (lo que se cobra por QR al hacer upgrade) |
| `annualCost` | number | sí | Bs/año (informativo; el upgrade cobra monthlyCost) |

Ejemplo:

```json
{
  "tierName": "OFICIAL",
  "salesLimitPerPeriod": 500,
  "activeProductsLimit": 200,
  "commissionPercentage": 3.5,
  "monthlyCost": 150,
  "annualCost": 1500
}
```

### Respuesta `201`

Tipo: [SubscriptionPlanEntity](esquemas.md#subscriptionplanentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "tierName": "PARTICULAR",
  "salesLimitPerPeriod": 10,
  "activeProductsLimit": null,
  "commissionPercentage": "5",
  "monthlyCost": "0",
  "annualCost": "0",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `El plan de suscripción ya existe` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-admin-subscriptions-id"></a>

## `PATCH /admin/subscriptions/{id}`

**Editar plan de suscripción**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | no |  |
| `salesLimitPerPeriod` | integer | no |  |
| `activeProductsLimit` | integer | no |  |
| `commissionPercentage` | number | no |  |
| `monthlyCost` | number | no |  |
| `annualCost` | number | no |  |

Ejemplo:

```json
{
  "tierName": "PARTICULAR",
  "salesLimitPerPeriod": 0,
  "activeProductsLimit": 0,
  "commissionPercentage": 0,
  "monthlyCost": 0,
  "annualCost": 0
}
```

### Respuesta `200`

Tipo: [SubscriptionPlanEntity](esquemas.md#subscriptionplanentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "tierName": "PARTICULAR",
  "salesLimitPerPeriod": 10,
  "activeProductsLimit": null,
  "commissionPercentage": "5",
  "monthlyCost": "0",
  "annualCost": "0",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `El nombre del plan (tierName) ya está en uso` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Plan de suscripción no encontrado`

---

<a id="get-admin-audit-logs"></a>

## `GET /admin/audit-logs`

**Registros de auditoría**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Toda mutación HTTP (POST/PUT/PATCH/DELETE) queda registrada, exitosa o no. Más recientes primero.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `limit` | query | integer | no | Por defecto 50, máximo efectivo 200 |
| `offset` | query | integer | no |  |

### Respuesta `200`

Tipo: [AuditLogEntity](esquemas.md#auditlogentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "entity": "PRODUCTS",
    "entityId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "action": "UPDATE",
    "changedBy": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "oldData": null,
    "newData": {
      "title": "Nuevo título"
    },
    "createdAt": "2026-09-30T14:00:00.000Z"
  }
]
```

### Errores

- **400**: `limit and offset must be positive numbers` · `Validation failed (numeric string is expected)`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-admin-orders-orderid-resolve-dispute"></a>

## `PATCH /admin/orders/{orderId}/resolve-dispute`

**Resolver la disputa de una orden**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Atajo sobre el ticket abierto de la orden (ver PATCH /support/ticket/:id/resolve). Solo órdenes DISPUTED. Si la orden no tiene ticket abierto, se crea uno a nombre del admin y se resuelve.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `orderId` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `action` | `REFUND_BUYER` \| `RELEASE_TO_SELLER` | sí |  |

Ejemplo:

```json
{
  "action": "RELEASE_TO_SELLER"
}
```

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Disputa resuelta exitosamente"
}
```

### Errores

- **400**: `Validation failed (enum string is expected)` · `La orden no está en disputa` · `No hay un ticket de soporte abierto para esta orden` · `{mensaje de error de la pasarela de pagos}`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Orden no encontrada`
- **409**: `El ticket ya fue resuelto, cerrado o está siendo procesado por otro agente`
- **500**: `No se pudo procesar la devolución de fondos` · `Internal server error`
