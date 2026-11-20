# Usuarios

Cambio de rol a vendedor, direcciones de entrega y derechos GDPR.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/users/me`](#get-users-me) | JWT (cualquier rol) | Mi perfil |
| `PATCH` | [`/users/me`](#patch-users-me) | JWT (cualquier rol) | Editar mi perfil (nombre, foto y preferencias) |
| `POST` | [`/users/upgrade-to-seller`](#post-users-upgrade-to-seller) | JWT (cualquier rol) | Convertirme en vendedor (crea mi tienda) |
| `POST` | [`/users/export-data`](#post-users-export-data) | JWT (cualquier rol) | Exportar mis datos personales (GDPR) |
| `POST` | [`/users/delete-account`](#post-users-delete-account) | JWT (cualquier rol) | Eliminar mi cuenta (soft delete, GDPR) |

---

<a id="get-users-me"></a>

## `GET /users/me`

**Mi perfil**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Datos de la cuenta + perfiles: `buyerProfile` (tier, preferencias), `sellerProfile` (tienda, kycStatus, plan, `hasBankAccount`) `deliveryProfile` (repartidor) y `staffMembership` (encargado de tienda). Los perfiles que el usuario no tiene vienen en null. Usarlo al iniciar la app y después de cambiar de rol.

### Respuesta `200`

Tipo: [MeResponseDto](esquemas.md#meresponsedto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "email": "user@market.com",
  "displayName": "Daniela Rojas",
  "phone": "+59177777777",
  "roles": [
    "BUYER",
    "SELLER"
  ],
  "status": "ACTIVE",
  "profilePictureUrl": null,
  "strikes": 0,
  "isTwoFactorEnabled": false,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "buyerProfile": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "tierLevel": "FRECUENTE",
    "monthlySpentAmount": "0",
    "preferredDepartment": null,
    "preferredCity": null
  },
  "sellerProfile": {
    "pickupZoneId": null,
    "pickupZone": {},
    "pickupReference": "Galería Central, planta baja",
    "pickupPhone": "70000000",
    "pickupHours": "Lun a Sáb 9:00–19:00",
    "pickupLat": "-16.495700",
    "pickupLng": "-68.133600",
    "autoReplyEnabled": true,
    "autoReplyTemplate": "¡Hola! Gracias por escribir a {tienda}.",
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "storeName": "Tienda Don Pepe",
    "logoUrl": null,
    "bannerUrl": null,
    "description": null,
    "hasPickupLocation": true,
    "hasPickupAddress": true,
    "viewCount": 340,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "department": "LA_PAZ",
    "city": "La Paz",
    "kycStatus": "APPROVED",
    "kycOcrFails": 0,
    "bankName": "Banco Nacional de Bolivia",
    "hasBankAccount": true,
    "storeCategory": {},
    "storeSubcategory": {},
    "plan": {},
    "planTerms": {}
  },
  "deliveryProfile": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "isVerified": true,
    "isActive": true,
    "department": "LA_PAZ",
    "city": "La Paz",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC",
    "riderType": "STANDARD",
    "createdAt": "2026-09-30T14:00:00.000Z"
  },
  "staffMembership": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "isActive": true,
    "canPrepareOrders": false
  }
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Usuario no encontrado`

---

<a id="patch-users-me"></a>

## `PATCH /users/me`

**Editar mi perfil (nombre, foto y preferencias)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Nombre visible (`displayName`, 2–60 caracteres; lo ven tiendas, compradores y repartidores), foto de perfil (subida antes con `POST /storage/upload`, context=profiles) y departamento/ciudad preferidos del comprador. Devuelve el perfil actualizado.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `displayName` | string | no | Nombre visible (chat, reseñas, órdenes) — largo mín. 2, largo máx. 60 |
| `profilePictureUrl` | string | no | Subir antes con POST /storage/upload (context=profiles) |
| `preferredDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Departamento preferido del comprador |
| `preferredCity` | string | no |  |

Ejemplo:

```json
{
  "displayName": "Daniela Rojas",
  "profilePictureUrl": "http://localhost:3003/uploads/profiles/uuid.webp",
  "preferredDepartment": "LA_PAZ",
  "preferredCity": "La Paz"
}
```

### Respuesta `200`

Tipo: [MeResponseDto](esquemas.md#meresponsedto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "email": "user@market.com",
  "displayName": "Daniela Rojas",
  "phone": "+59177777777",
  "roles": [
    "BUYER",
    "SELLER"
  ],
  "status": "ACTIVE",
  "profilePictureUrl": null,
  "strikes": 0,
  "isTwoFactorEnabled": false,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "buyerProfile": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "tierLevel": "FRECUENTE",
    "monthlySpentAmount": "0",
    "preferredDepartment": null,
    "preferredCity": null
  },
  "sellerProfile": {
    "pickupZoneId": null,
    "pickupZone": {},
    "pickupReference": "Galería Central, planta baja",
    "pickupPhone": "70000000",
    "pickupHours": "Lun a Sáb 9:00–19:00",
    "pickupLat": "-16.495700",
    "pickupLng": "-68.133600",
    "autoReplyEnabled": true,
    "autoReplyTemplate": "¡Hola! Gracias por escribir a {tienda}.",
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "storeName": "Tienda Don Pepe",
    "logoUrl": null,
    "bannerUrl": null,
    "description": null,
    "hasPickupLocation": true,
    "hasPickupAddress": true,
    "viewCount": 340,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "department": "LA_PAZ",
    "city": "La Paz",
    "kycStatus": "APPROVED",
    "kycOcrFails": 0,
    "bankName": "Banco Nacional de Bolivia",
    "hasBankAccount": true,
    "storeCategory": {},
    "storeSubcategory": {},
    "plan": {},
    "planTerms": {}
  },
  "deliveryProfile": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "isVerified": true,
    "isActive": true,
    "department": "LA_PAZ",
    "city": "La Paz",
    "vehicleType": "Moto",
    "licensePlate": "1234ABC",
    "riderType": "STANDARD",
    "createdAt": "2026-09-30T14:00:00.000Z"
  },
  "staffMembership": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "isActive": true,
    "canPrepareOrders": false
  }
}
```

### Errores

- **400**: `El nombre debe tener al menos 2 caracteres` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Usuario no encontrado`

---

<a id="post-users-upgrade-to-seller"></a>

## `POST /users/upgrade-to-seller`

**Convertirme en vendedor (crea mi tienda)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Para usuarios que se registraron sin `ci`. Crea un SellerProfile con nombre provisional `Tienda-xxxxxxxx`, department LA_PAZ, city "Por definir", plan PARTICULAR y kycStatus UNVERIFIED, y agrega el rol SELLER.

El nuevo rol funciona desde el siguiente request (no hace falta re-loguear); el campo `roles` del JWT queda desactualizado, así que la UI debe refrescar con `GET /users/me`.

Siguientes pasos para poder vender: `PATCH /stores/profile`, `POST /auth/kyc/upload` y `PATCH /stores/bank-details`.

### Respuesta `201`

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
  "pickupZoneId": null,
  "pickupZone": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "city": "La Paz",
    "department": "LA_PAZ"
  },
  "pickupReference": null,
  "pickupLat": "-16.495700",
  "pickupLng": "-68.133600",
  "pickupPhone": "70000000",
  "pickupHours": "Lun a Sáb 9:00–19:00",
  "autoReplyEnabled": true,
  "autoReplyTemplate": null,
  "viewCount": 0,
  "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `El usuario ya tiene un perfil de vendedor`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="post-users-export-data"></a>

## `POST /users/export-data`

**Exportar mis datos personales (GDPR)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Devuelve el User (sin passwordHash) con buyerProfile (+ orders), sellerProfile (+ products) y notifications.

Para leer el perfil propio en la UI usar `GET /users/me` (más liviano).

### Respuesta `201`

Tipo: [UserExportDto](esquemas.md#userexportdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "email": "user@market.com",
  "displayName": "Daniela Rojas",
  "phone": "+59177777777",
  "roles": [
    "BUYER"
  ],
  "status": "ACTIVE",
  "profilePictureUrl": null,
  "strikes": 0,
  "isTwoFactorEnabled": false,
  "failedLoginAttempts": 0,
  "lockedUntil": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "buyerProfile": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "tierLevel": "FRECUENTE",
    "monthlySpentAmount": "0",
    "preferredDepartment": null,
    "preferredCity": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "orders": [
      {}
    ]
  },
  "sellerProfile": {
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
    "pickupZoneId": null,
    "pickupZone": {},
    "pickupReference": null,
    "pickupLat": "-16.495700",
    "pickupLng": "-68.133600",
    "pickupPhone": "70000000",
    "pickupHours": "Lun a Sáb 9:00–19:00",
    "autoReplyEnabled": true,
    "autoReplyTemplate": null,
    "viewCount": 0,
    "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "products": [
      {}
    ]
  },
  "notifications": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Pago exitoso",
      "message": "Tu pago para el pedido ... ha sido confirmado.",
      "isRead": false,
      "type": "ORDER",
      "link": "/orders/3f1c2a9e-...",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ]
}
```

### Errores

- **400**: `Usuario no encontrado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="post-users-delete-account"></a>

## `POST /users/delete-account`

**Eliminar mi cuenta (soft delete, GDPR)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Marca la cuenta como BANNED, renombra email y celular (`deleted_<timestamp>_...`), setea deletedAt y borra la foto de KYC. Desde ese momento el token deja de funcionar (401). El front debe borrar la sesión local.

También libera el celular, vacía el carrito, pausa los productos y cancela las ofertas si era vendedor.

### Respuesta `201`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Cuenta eliminada"
}
```

### Errores

- **400**: `Usuario no encontrado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
