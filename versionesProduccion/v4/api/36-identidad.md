# Verificación de identidad

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/identity/verifications/me`](#get-identity-verifications-me) | JWT (cualquier rol) | Mis verificaciones de identidad (la última por propósito) |
| `POST` | [`/identity/verifications`](#post-identity-verifications) | JWT (cualquier rol) | Iniciar verificación (vendedor o repartidor) |
| `PUT` | [`/identity/verifications/{id}/documents/{kind}`](#put-identity-verifications-id-documents-kind) | JWT (cualquier rol) | Subir foto: CI_FRONT, CI_BACK o SELFIE |
| `POST` | [`/identity/verifications/{id}/submit`](#post-identity-verifications-id-submit) | JWT (cualquier rol) | Enviar a verificar |

---

<a id="get-identity-verifications-me"></a>

## `GET /identity/verifications/me`

**Mis verificaciones de identidad (la última por propósito)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Respuesta `200`

Tipo: [IdentityVerificationDto](esquemas.md#identityverificationdto)[]

```json
[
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
    "hasSelfie": false
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="post-identity-verifications"></a>

## `POST /identity/verifications`

**Iniciar verificación (vendedor o repartidor)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).
- **Rate limit:** 5 solicitudes / hora (además del global de 100 req/min por IP).

Declara el CI y acepta el consentimiento. Devuelve `livenessChallenge`: el gesto y el código que deben verse en la selfie (prueba de vida). Luego subir `CI_FRONT`, `CI_BACK` y `SELFIE` y enviar con `/submit`. Un vendedor con KYC ya aprobado no tiene que verificarse de nuevo.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `purpose` | `SELLER` \| `RIDER` | sí |  |
| `ciNumber` | string | sí | Número de carnet (CI) declarado |
| `consent` | boolean | sí | Consentimiento para tratar su imagen y datos del carnet |

Ejemplo:

```json
{
  "purpose": "RIDER",
  "ciNumber": "1234567",
  "consent": true
}
```

### Respuesta `201`

Tipo: [IdentityActionResponseDto](esquemas.md#identityactionresponsedto)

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
  "message": "Sube el anverso y reverso de tu carnet y la selfie"
}
```

### Errores

- **400**: `Número de carnet inválido` · `Debes aceptar el tratamiento de tus datos para verificar tu identidad` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **409**: `Este carnet ya está verificado en otra cuenta`
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="put-identity-verifications-id-documents-kind"></a>

## `PUT /identity/verifications/{id}/documents/{kind}`

**Subir foto: CI_FRONT, CI_BACK o SELFIE**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Imagen JPG/PNG/WEBP/HEIC de hasta 8 MB. Se guarda en el contexto privado `identity` del storage. Reemplaza la foto anterior del mismo tipo.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |
| `kind` | ruta | string | sí |  |

### Body (`multipart/form-data`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `file` | archivo | sí |  |

### Respuesta `200`

Tipo: [IdentityVerificationDto](esquemas.md#identityverificationdto)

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
  "hasSelfie": false
}
```

### Errores

- **400**: `El archivo es obligatorio` · `La imagen debe ser JPG, PNG, WEBP o HEIC` · `Esta verificación ya fue enviada`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Verificación no encontrada`
- **413**: `File too large`

---

<a id="post-identity-verifications-id-submit"></a>

## `POST /identity/verifications/{id}/submit`

**Enviar a verificar**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

El proveedor configurado decide en segundo plano o la verificación queda en revisión del admin (MANUAL_REVIEW). El resultado llega por notificación.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `201`

Tipo: [IdentityActionResponseDto](esquemas.md#identityactionresponsedto)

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
  "message": "Sube el anverso y reverso de tu carnet y la selfie"
}
```

### Errores

- **400**: `Faltan fotos: anverso, reverso y selfie` · `Esta verificación ya fue enviada`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Verificación no encontrada`
