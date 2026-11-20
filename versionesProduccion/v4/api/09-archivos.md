# Archivos (storage)

Subida de archivos (devuelve URLs para usar en otros endpoints).

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/storage/upload`](#post-storage-upload) | JWT (cualquier rol) | Subir un archivo |
| `POST` | [`/storage/upload-multiple`](#post-storage-upload-multiple) | JWT (cualquier rol) | Subir hasta 5 archivos |

---

<a id="post-storage-upload"></a>

## `POST /storage/upload`

**Subir un archivo**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).
- **Rate limit:** 10 solicitudes / minuto (además del global de 100 req/min por IP).

`multipart/form-data` con `file` y `context` (products | profiles | chat | documents | categories). Devuelve la URL pública, que luego se manda en el endpoint correspondiente (p. ej. imageUrl de una categoría, imageUrls de un ticket).

### Body (`multipart/form-data`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `file` | archivo | sí | Archivo (máx. 5 MB) |
| `context` | `products` \| `profiles` \| `chat` \| `documents` \| `categories` | sí |  |

### Respuesta `201`

Tipo: [UploadResponseDto](esquemas.md#uploadresponsedto)

```json
{
  "url": "http://localhost:3003/uploads/products/uuid.webp"
}
```

### Errores

- **400**: `Archivo no proporcionado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **413**: `File too large`
- **429**: `ThrottlerException: Too Many Requests`
- **500**: `Error al subir el archivo`

---

<a id="post-storage-upload-multiple"></a>

## `POST /storage/upload-multiple`

**Subir hasta 5 archivos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).
- **Rate limit:** 10 solicitudes / minuto (además del global de 100 req/min por IP).

`multipart/form-data` con el campo `files` repetido (máx. 5) y `context`. Devuelve las URLs en el mismo orden.

### Body (`multipart/form-data`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `files` | archivo[] | sí | Hasta 5 archivos, máx. 5 MB cada uno. Campo repetido "files" |
| `context` | `products` \| `profiles` \| `chat` \| `documents` \| `categories` | sí |  |

### Respuesta `201`

Tipo: [UploadMultipleResponseDto](esquemas.md#uploadmultipleresponsedto)

```json
{
  "urls": [
    "http://localhost:3003/uploads/products/a.webp",
    "http://localhost:3003/uploads/products/b.webp"
  ]
}
```

### Errores

- **400**: `Archivos no proporcionados` · `Unexpected field` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **413**: `File too large`
- **429**: `ThrottlerException: Too Many Requests`
- **500**: `Error al subir los archivos`
