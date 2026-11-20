# Registro de repartidores

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery/application`](#get-delivery-application) | JWT (cualquier rol) | Mi solicitud de repartidor y mi verificación de identidad |
| `PUT` | [`/delivery/application`](#put-delivery-application) | JWT (cualquier rol) | Guardar mis datos de repartidor |
| `POST` | [`/delivery/application/submit`](#post-delivery-application-submit) | JWT (cualquier rol) | Enviar mi solicitud |

---

<a id="get-delivery-application"></a>

## `GET /delivery/application`

**Mi solicitud de repartidor y mi verificación de identidad**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Respuesta `200`

Tipo: [MyRiderApplicationDto](esquemas.md#myriderapplicationdto)

```json
{
  "application": {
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
  },
  "identity": [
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
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="put-delivery-application"></a>

## `PUT /delivery/application`

**Guardar mis datos de repartidor**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Tipo (PRIORITY / STANDARD), ciudad base y vehículo. La documentación es la misma que la del vendedor: carnet + selfie (`/identity/verifications`, purpose=RIDER).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `riderType` | `PRIORITY` \| `STANDARD` | no | PRIORITY: un paquete directo tienda → comprador. STANDARD: rutas del depósito. — por defecto `"STANDARD"` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `vehicleType` | string | sí |  |
| `licensePlate` | string | no |  |
| `emergencyContactName` | string | no |  |
| `emergencyContactPhone` | string | no |  |

Ejemplo:

```json
{
  "riderType": "PRIORITY",
  "department": "LA_PAZ",
  "city": "El Alto",
  "vehicleType": "Moto",
  "licensePlate": "1234ABC",
  "emergencyContactName": "María Quispe",
  "emergencyContactPhone": "70000002"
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

- **400**: `Tu solicitud ya fue enviada` · `Ya eres repartidor` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="post-delivery-application-submit"></a>

## `POST /delivery/application/submit`

**Enviar mi solicitud**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Requiere la verificación de identidad enviada o aprobada. El admin aprueba y se crea el perfil de repartidor.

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

- **400**: `Primero verifica tu identidad (carnet + selfie)` · `Tu solicitud ya fue enviada`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Primero completa tus datos de repartidor`
