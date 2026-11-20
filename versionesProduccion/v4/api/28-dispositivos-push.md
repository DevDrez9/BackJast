# Dispositivos para notificaciones push

Tokens FCM de cada dispositivo para notificaciones push.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/users/me/devices`](#post-users-me-devices) | JWT (cualquier rol) | Registrar el token push (FCM) de este dispositivo |
| `GET` | [`/users/me/devices`](#get-users-me-devices) | JWT (cualquier rol) | Mis dispositivos registrados para push |
| `DELETE` | [`/users/me/devices/{token}`](#delete-users-me-devices-token) | JWT (cualquier rol) | Quitar el token push de este dispositivo (cerrar sesión) |

---

<a id="post-users-me-devices"></a>

## `POST /users/me/devices`

**Registrar el token push (FCM) de este dispositivo**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Llamar al iniciar sesión y cada vez que FCM renueve el token. Idempotente por token; si el token estaba en otra cuenta pasa a esta. Al cerrar sesión llamar a `DELETE /users/me/devices/:token`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Token de Firebase Cloud Messaging del dispositivo |
| `platform` | `ANDROID` \| `IOS` \| `WEB` | sí |  |

Ejemplo:

```json
{
  "token": "dQw4w9WgXcQ:APA91bH...",
  "platform": "ANDROID"
}
```

### Respuesta `201`

Tipo: [UserDeviceEntity](esquemas.md#userdeviceentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "token": "fcm-token...",
  "platform": "ANDROID",
  "lastSeenAt": "2026-09-30T14:00:00.000Z",
  "createdAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="get-users-me-devices"></a>

## `GET /users/me/devices`

**Mis dispositivos registrados para push**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Respuesta `200`

Tipo: [UserDeviceEntity](esquemas.md#userdeviceentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "token": "fcm-token...",
    "platform": "ANDROID",
    "lastSeenAt": "2026-09-30T14:00:00.000Z",
    "createdAt": "2026-09-30T14:00:00.000Z"
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="delete-users-me-devices-token"></a>

## `DELETE /users/me/devices/{token}`

**Quitar el token push de este dispositivo (cerrar sesión)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

El token va en la URL codificado con encodeURIComponent. Idempotente.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `token` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Dispositivo eliminado"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
