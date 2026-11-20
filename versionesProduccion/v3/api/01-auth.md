# Autenticación

Registro, login, 2FA, KYC y recuperación de contraseña.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/auth/register`](#post-auth-register) | Público | Registrar usuario (comprador, o comprador + vendedor si envía ci) |
| `POST` | [`/auth/login`](#post-auth-login) | Público | Iniciar sesión con celular + contraseña |
| `POST` | [`/auth/kyc/upload`](#post-auth-kyc-upload) | JWT y rol `SELLER` | Subir foto del carnet para KYC (vendedor) |
| `POST` | [`/auth/2fa/generate`](#post-auth-2fa-generate) | JWT y rol `SELLER` | Generar secreto 2FA y QR (vendedor) |
| `POST` | [`/auth/2fa/enable`](#post-auth-2fa-enable) | JWT y rol `SELLER` | Activar 2FA confirmando un código (vendedor) |
| `POST` | [`/auth/2fa/disable`](#post-auth-2fa-disable) | JWT y rol `SELLER` | Desactivar 2FA (vendedor) |
| `POST` | [`/auth/2fa/verify`](#post-auth-2fa-verify) | `Authorization: Bearer <tempToken>` (el devuelto por /auth/login, válido 5 min) — NO el accessToken | Completar el login con el código 2FA |
| `POST` | [`/auth/forgot-password`](#post-auth-forgot-password) | Público | Solicitar email de recuperación de contraseña |
| `POST` | [`/auth/change-password`](#post-auth-change-password) | JWT (cualquier rol) | Cambiar mi contraseña (con sesión iniciada) |
| `POST` | [`/auth/reset-password`](#post-auth-reset-password) | Público | Restablecer contraseña con el token del email |

---

<a id="post-auth-register"></a>

## `POST /auth/register`

**Registrar usuario (comprador, o comprador + vendedor si envía ci)**

- **Acceso:** público (sin token).

Crea el User con su BuyerProfile (rol BUYER). Si se manda `ci`, agrega el rol SELLER y crea un SellerProfile con nombre provisional `Tienda-<timestamp>`, plan PARTICULAR y kycStatus UNVERIFIED.

Devuelve directamente la sesión (no hace falta llamar a /auth/login después).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |
| `displayName` | string | no | Nombre visible (chat, reseñas, órdenes). Opcional: si no se envía se deriva del correo y se puede editar con PATCH /users/me — largo mín. 2, largo máx. 60 |
| `phone` | string | sí | Celular en formato internacional (+591...). Es el usuario para el login |
| `password` | string | sí | Mínimo 8 caracteres, con mayúscula, minúscula y al menos un número o símbolo — largo mín. 8 |
| `ci` | string | no | Carnet de identidad. Si se envía, la cuenta se crea con roles BUYER + SELLER y una tienda con nombre provisional |

Ejemplo:

```json
{
  "email": "user@market.com",
  "displayName": "Daniela Rojas",
  "phone": "+59177777777",
  "password": "Password123!",
  "ci": "1234567"
}
```

### Respuesta `201`

Tipo: [AuthResponseDto](esquemas.md#authresponsedto)

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "user@market.com",
    "displayName": "Daniela Rojas",
    "roles": [
      "BUYER",
      "SELLER"
    ]
  }
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **409**: `El correo electrónico, celular o carnet de identidad ya están registrados`

---

<a id="post-auth-login"></a>

## `POST /auth/login`

**Iniciar sesión con celular + contraseña**

- **Acceso:** público (sin token).
- **Rate limit:** 5 solicitudes / minuto (además del global de 100 req/min por IP).

La respuesta 200 tiene UNA de dos formas:

1. `{ accessToken, user }` → sesión lista.
2. `{ message: "2FA required", tempToken }` → el usuario tiene 2FA: pedir el código de 6 dígitos y llamar a `POST /auth/2fa/verify` con `Authorization: Bearer <tempToken>`.

Tras 5 contraseñas incorrectas seguidas la cuenta se bloquea 15 minutos.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `phone` | string | sí | El login es por celular, no por email |
| `password` | string | sí |  |

Ejemplo:

```json
{
  "phone": "+59177777777",
  "password": "Password123!"
}
```

### Respuesta `200`

Tipo: [AuthResponseDto](esquemas.md#authresponsedto) \| [TwoFactorRequiredDto](esquemas.md#twofactorrequireddto)

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "user@market.com",
    "displayName": "Daniela Rojas",
    "roles": [
      "BUYER",
      "SELLER"
    ]
  }
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Credenciales inválidas` · `Cuenta bloqueada. Intente de nuevo más tarde.` · `Tu cuenta está suspendida o fue eliminada. Contacta a soporte.`
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="post-auth-kyc-upload"></a>

## `POST /auth/kyc/upload`

**Subir foto del carnet para KYC (vendedor)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.
- **Rate limit:** 3 solicitudes / hora (además del global de 100 req/min por IP).

`multipart/form-data` con `file` (imagen) y `ci`. Guarda la foto, pone kycStatus=PENDING y encola un OCR en segundo plano que busca el número de CI en la imagen. Si el OCR falla 3 veces el estado pasa a MANUAL_REVIEW.

La aprobación final (APPROVED / REJECTED) la hace un ADMIN con `PATCH /admin/kyc/:sellerId`; el vendedor recibe una notificación. Publicar productos exige kycStatus=APPROVED.

### Body (`multipart/form-data`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `file` | archivo | sí | Foto del carnet (máx. 5 MB) |
| `ci` | string | sí | Número de CI que debe leerse en la foto |

### Respuesta `201`

Tipo: [KycUploadResponseDto](esquemas.md#kycuploadresponsedto)

```json
{
  "message": "KYC en proceso de verificación (Pendiente)",
  "url": "http://localhost:3003/uploads/kyc/uuid.webp",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Errores

- **400**: `El archivo es obligatorio` · `El CI es obligatorio en el body`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **413**: `File too large`
- **429**: `ThrottlerException: Too Many Requests`
- **500**: `Error al subir el archivo` · `Internal server error`

---

<a id="post-auth-2fa-generate"></a>

## `POST /auth/2fa/generate`

**Generar secreto 2FA y QR (vendedor)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Paso 1 para activar 2FA: mostrar `qrCode` (data URL, va directo en el src de una imagen) para escanearlo con la app autenticadora; luego confirmar con `POST /auth/2fa/enable`. Si el 2FA ya está activo hay que desactivarlo primero (`POST /auth/2fa/disable`).

### Respuesta `201`

Tipo: [TwoFactorSecretDto](esquemas.md#twofactorsecretdto)

```json
{
  "secret": "JBSWY3DPEHPK3PXP",
  "qrCode": "data:image/png;base64,iVBORw0KGgo..."
}
```

### Errores

- **400**: `El 2FA ya está activo. Desactívalo antes de generar un nuevo secreto.`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="post-auth-2fa-enable"></a>

## `POST /auth/2fa/enable`

**Activar 2FA confirmando un código (vendedor)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.
- **Rate limit:** 5 solicitudes / minuto (además del global de 100 req/min por IP).

Paso 2. A partir de aquí /auth/login devolverá `tempToken` y exigirá el código.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Código de 6 dígitos de la app autenticadora (Google Authenticator, Authy…) |

Ejemplo:

```json
{
  "token": "123456"
}
```

### Respuesta `201`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "2FA activado exitosamente"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción` · `Debe generar el secreto primero` · `Código 2FA inválido`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="post-auth-2fa-disable"></a>

## `POST /auth/2fa/disable`

**Desactivar 2FA (vendedor)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.
- **Rate limit:** 5 solicitudes / minuto (además del global de 100 req/min por IP).

Requiere un código válido de la app autenticadora. Borra el secreto: para volver a activarlo hay que repetir generate + enable.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Código de 6 dígitos de la app autenticadora (Google Authenticator, Authy…) |

Ejemplo:

```json
{
  "token": "123456"
}
```

### Respuesta `201`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "2FA desactivado"
}
```

### Errores

- **400**: `El 2FA no está activo` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción` · `Código 2FA inválido`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="post-auth-2fa-verify"></a>

## `POST /auth/2fa/verify`

**Completar el login con el código 2FA**

- **Acceso:** `Authorization: Bearer <tempToken>` (el devuelto por /auth/login, válido 5 min) — NO el accessToken.
- **Rate limit:** 5 solicitudes / minuto (además del global de 100 req/min por IP).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Código de 6 dígitos de la app autenticadora (Google Authenticator, Authy…) |

Ejemplo:

```json
{
  "token": "123456"
}
```

### Respuesta `201`

Tipo: [AuthResponseDto](esquemas.md#authresponsedto)

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "email": "user@market.com",
    "displayName": "Daniela Rojas",
    "roles": [
      "BUYER",
      "SELLER"
    ]
  }
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Se esperaba un token temporal de 2FA` · `2FA no está habilitado` · `Código 2FA inválido`
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="post-auth-forgot-password"></a>

## `POST /auth/forgot-password`

**Solicitar email de recuperación de contraseña**

- **Acceso:** público (sin token).
- **Rate limit:** 3 solicitudes / minuto (además del global de 100 req/min por IP).

Responde siempre el mismo mensaje, exista o no el email (evita enumeración de usuarios). Si existe, envía un link `FRONTEND_URL/reset-password?token=<jwt>` válido 15 minutos. El front necesita la ruta `/reset-password` que lea `token` del query.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |

Ejemplo:

```json
{
  "email": "user@market.com"
}
```

### Respuesta `201`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Si el correo existe, se enviará un enlace de recuperación"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="post-auth-change-password"></a>

## `POST /auth/change-password`

**Cambiar mi contraseña (con sesión iniciada)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).
- **Rate limit:** 5 solicitudes / minuto (además del global de 100 req/min por IP).

Pide la contraseña actual. La nueva sigue las mismas reglas que el registro. El token actual sigue siendo válido hasta que venza (no hay revocación de JWT); por seguridad el front puede pedir iniciar sesión de nuevo.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `currentPassword` | string | sí | Contraseña actual |
| `newPassword` | string | sí | Mismas reglas que en el registro — largo mín. 8 |

Ejemplo:

```json
{
  "currentPassword": "Password123!",
  "newPassword": "NuevaPassword123!"
}
```

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Contraseña actualizada"
}
```

### Errores

- **400**: `La nueva contraseña debe ser distinta de la actual` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción` · `La contraseña actual no es correcta`
- **404**: `Usuario no encontrado`
- **429**: `ThrottlerException: Too Many Requests`

---

<a id="post-auth-reset-password"></a>

## `POST /auth/reset-password`

**Restablecer contraseña con el token del email**

- **Acceso:** público (sin token).

También desbloquea la cuenta (resetea los intentos fallidos de login).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Token recibido en el link del email (?token=...). Vence en 15 min |
| `password` | string | sí | Mismas reglas que en el registro — largo mín. 8 |

Ejemplo:

```json
{
  "token": "eyJhbGciOi...",
  "password": "NuevaPassword123!"
}
```

### Respuesta `201`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Contraseña actualizada exitosamente"
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Token inválido o expirado`
