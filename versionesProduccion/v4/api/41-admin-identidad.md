# Admin: identidad y solicitudes de repartidor

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/identity/verifications`](#get-admin-identity-verifications) | JWT y rol `ADMIN` o `SUPPORT` | Verificaciones para revisar (por defecto MANUAL_REVIEW) |
| `GET` | [`/admin/identity/verifications/{id}`](#get-admin-identity-verifications-id) | JWT y rol `ADMIN` o `SUPPORT` | Detalle para revisar: fotos, CI declarado, OCR, puntajes y el mismo CI en otras cuentas |
| `POST` | [`/admin/identity/verifications/{id}/decision`](#post-admin-identity-verifications-id-decision) | JWT y rol `ADMIN` | Aprobar o rechazar una verificación |
| `GET` | [`/admin/delivery/applications`](#get-admin-delivery-applications) | JWT y rol `ADMIN` o `SUPPORT` | Solicitudes de repartidor |
| `POST` | [`/admin/delivery/applications/{id}/approve`](#post-admin-delivery-applications-id-approve) | JWT y rol `ADMIN` | Aprobar repartidor |
| `PATCH` | [`/admin/delivery/applications/{id}/reject`](#patch-admin-delivery-applications-id-reject) | JWT y rol `ADMIN` | Pedir cambios o rechazar |

---

<a id="get-admin-identity-verifications"></a>

## `GET /admin/identity/verifications`

**Verificaciones para revisar (por defecto MANUAL_REVIEW)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN` o `SUPPORT`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `PENDING` \| `PROCESSING` \| `MANUAL_REVIEW` \| `APPROVED` \| `REJECTED` | no |  |
| `purpose` | query | `SELLER` \| `RIDER` | no |  |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [IdentityReviewPageDto](esquemas.md#identityreviewpagedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "purpose": "SELLER",
      "provider": "MANUAL",
      "providerRef": null,
      "status": "PENDING",
      "ciFrontUrl": null,
      "ciBackUrl": null,
      "selfieUrl": null,
      "livenessChallenge": "Muestra 3 dedos y escribe el código 4821 en un papel",
      "ocrMatched": null,
      "faceMatchScore": null,
      "livenessScore": null,
      "attempts": 0,
      "rejectionReason": null,
      "reviewedById": null,
      "reviewedAt": null,
      "consentAt": "2026-10-14T18:00:00.000Z",
      "consentVersion": "2026-10",
      "mediaPurgedAt": null,
      "isLegacy": false,
      "createdAt": "2026-10-14T18:00:00.000Z",
      "updatedAt": "2026-10-14T18:00:00.000Z",
      "hasCiFront": false,
      "hasCiBack": false,
      "hasSelfie": false,
      "user": {}
    }
  ],
  "total": 3,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-admin-identity-verifications-id"></a>

## `GET /admin/identity/verifications/{id}`

**Detalle para revisar: fotos, CI declarado, OCR, puntajes y el mismo CI en otras cuentas**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN` o `SUPPORT`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [IdentityAdminDetailDto](esquemas.md#identityadmindetaildto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "purpose": "SELLER",
  "provider": "MANUAL",
  "providerRef": null,
  "status": "PENDING",
  "ciFrontUrl": null,
  "ciBackUrl": null,
  "selfieUrl": null,
  "livenessChallenge": "Muestra 3 dedos y escribe el código 4821 en un papel",
  "ocrMatched": null,
  "faceMatchScore": null,
  "livenessScore": null,
  "attempts": 0,
  "rejectionReason": null,
  "reviewedById": null,
  "reviewedAt": null,
  "consentAt": "2026-10-14T18:00:00.000Z",
  "consentVersion": "2026-10",
  "mediaPurgedAt": null,
  "isLegacy": false,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "hasCiFront": false,
  "hasCiBack": false,
  "hasSelfie": false,
  "ciNumber": "1234567",
  "ocrData": {
    "text": "…",
    "ciNumber": "1234567"
  },
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "daniela@gmail.com",
    "displayName": "Daniela Rojas",
    "phone": "70000000"
  },
  "sameCiInOtherAccounts": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "status": "REJECTED",
      "purpose": "RIDER"
    }
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Verificación no encontrada`

---

<a id="post-admin-identity-verifications-id-decision"></a>

## `POST /admin/identity/verifications/{id}/decision`

**Aprobar o rechazar una verificación**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Aprobar sincroniza el KYC del vendedor (kycStatus=APPROVED). Un CI aprobado no puede aprobarse en otra cuenta.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `decision` | `APPROVED` \| `REJECTED` | sí |  |
| `reason` | string | no |  |

Ejemplo:

```json
{
  "decision": "APPROVED",
  "reason": "La selfie no coincide con la foto del carnet"
}
```

### Respuesta `201`

Tipo: [IdentityAdminDetailDto](esquemas.md#identityadmindetaildto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "purpose": "SELLER",
  "provider": "MANUAL",
  "providerRef": null,
  "status": "PENDING",
  "ciFrontUrl": null,
  "ciBackUrl": null,
  "selfieUrl": null,
  "livenessChallenge": "Muestra 3 dedos y escribe el código 4821 en un papel",
  "ocrMatched": null,
  "faceMatchScore": null,
  "livenessScore": null,
  "attempts": 0,
  "rejectionReason": null,
  "reviewedById": null,
  "reviewedAt": null,
  "consentAt": "2026-10-14T18:00:00.000Z",
  "consentVersion": "2026-10",
  "mediaPurgedAt": null,
  "isLegacy": false,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z",
  "hasCiFront": false,
  "hasCiBack": false,
  "hasSelfie": false,
  "ciNumber": "1234567",
  "ocrData": {
    "text": "…",
    "ciNumber": "1234567"
  },
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "daniela@gmail.com",
    "displayName": "Daniela Rojas",
    "phone": "70000000"
  },
  "sameCiInOtherAccounts": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "status": "REJECTED",
      "purpose": "RIDER"
    }
  ]
}
```

### Errores

- **400**: `Indica el motivo del rechazo` · `Solo se deciden verificaciones en revisión` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Verificación no encontrada`
- **409**: `Este carnet ya está verificado en otra cuenta`

---

<a id="get-admin-delivery-applications"></a>

## `GET /admin/delivery/applications`

**Solicitudes de repartidor**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN` o `SUPPORT`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `DRAFT` \| `SUBMITTED` \| `NEEDS_CHANGES` \| `APPROVED` \| `REJECTED` | no |  |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [RiderApplicationPageDto](esquemas.md#riderapplicationpagedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "status": "DRAFT",
      "riderType": "STANDARD",
      "department": "LA_PAZ",
      "city": "El Alto",
      "vehicleType": "MOTO",
      "licensePlate": "1234-ABC",
      "emergencyContactName": "María Quispe",
      "emergencyContactPhone": "71111111",
      "identityVerificationId": null,
      "rejectionReason": null,
      "reviewedById": null,
      "reviewedAt": null,
      "submittedAt": null,
      "createdAt": "2026-10-14T18:00:00.000Z",
      "updatedAt": "2026-10-14T18:00:00.000Z",
      "user": {},
      "identityStatus": "APPROVED"
    }
  ],
  "total": 2,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-admin-delivery-applications-id-approve"></a>

## `POST /admin/delivery/applications/{id}/approve`

**Aprobar repartidor**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Crea el DeliveryProfile (verificado) y agrega el rol DELIVERY en una sola transacción.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [RiderApplicationEntity](esquemas.md#riderapplicationentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "status": "DRAFT",
  "riderType": "STANDARD",
  "department": "LA_PAZ",
  "city": "El Alto",
  "vehicleType": "MOTO",
  "licensePlate": "1234-ABC",
  "emergencyContactName": "María Quispe",
  "emergencyContactPhone": "71111111",
  "identityVerificationId": null,
  "rejectionReason": null,
  "reviewedById": null,
  "reviewedAt": null,
  "submittedAt": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z"
}
```

### Errores

- **400**: `Solo se aprueban solicitudes enviadas` · `La identidad del postulante todavía no está aprobada`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Solicitud no encontrada`

---

<a id="patch-admin-delivery-applications-id-reject"></a>

## `PATCH /admin/delivery/applications/{id}/reject`

**Pedir cambios o rechazar**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |
| `needsChanges` | boolean | no | true = puede corregir y reenviar (NEEDS_CHANGES); false = rechazo definitivo — por defecto `true` |

Ejemplo:

```json
{
  "reason": "Falta la placa del vehículo",
  "needsChanges": true
}
```

### Respuesta `200`

Tipo: [RiderApplicationEntity](esquemas.md#riderapplicationentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "status": "DRAFT",
  "riderType": "STANDARD",
  "department": "LA_PAZ",
  "city": "El Alto",
  "vehicleType": "MOTO",
  "licensePlate": "1234-ABC",
  "emergencyContactName": "María Quispe",
  "emergencyContactPhone": "71111111",
  "identityVerificationId": null,
  "rejectionReason": null,
  "reviewedById": null,
  "reviewedAt": null,
  "submittedAt": null,
  "createdAt": "2026-10-14T18:00:00.000Z",
  "updatedAt": "2026-10-14T18:00:00.000Z"
}
```

### Errores

- **400**: `Solo se revisan solicitudes enviadas` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Solicitud no encontrada`
