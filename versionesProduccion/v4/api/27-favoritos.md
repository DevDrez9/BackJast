# Favoritos

Productos favoritos guardados en el servidor (sincronizados entre dispositivos).

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/users/me/favorites`](#get-users-me-favorites) | JWT (cualquier rol) | Mis favoritos |
| `POST` | [`/users/me/favorites`](#post-users-me-favorites) | JWT (cualquier rol) | Agregar un producto a favoritos |
| `GET` | [`/users/me/favorites/ids`](#get-users-me-favorites-ids) | JWT (cualquier rol) | Ids de mis productos favoritos (para pintar los corazones) |
| `POST` | [`/users/me/favorites/sync`](#post-users-me-favorites-sync) | JWT (cualquier rol) | Subir los favoritos guardados en el teléfono |
| `DELETE` | [`/users/me/favorites/{productId}`](#delete-users-me-favorites-productid) | JWT (cualquier rol) | Quitar un producto de favoritos |

---

<a id="get-users-me-favorites"></a>

## `GET /users/me/favorites`

**Mis favoritos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Más recientes primero (máx. 500). Cada favorito trae el producto con su tienda y la oferta vigente. Los productos eliminados no aparecen; los pausados o sin stock sí (revisar `product.status` y `product.stockAvailable`).

### Respuesta `200`

Tipo: [FavoriteDto](esquemas.md#favoritedto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "product": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Polera oversize",
      "price": "100",
      "imageUrls": [],
      "status": "ACTIVE",
      "stockAvailable": 5,
      "department": "LA_PAZ",
      "city": "La Paz",
      "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "seller": {},
      "offers": [
        {}
      ]
    }
  }
]
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="post-users-me-favorites"></a>

## `POST /users/me/favorites`

**Agregar un producto a favoritos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Idempotente: si ya estaba, devuelve el mismo favorito.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Product.id |

Ejemplo:

```json
{
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `201`

Tipo: [FavoriteDto](esquemas.md#favoritedto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "product": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "title": "Polera oversize",
    "price": "100",
    "imageUrls": [],
    "status": "ACTIVE",
    "stockAvailable": 5,
    "department": "LA_PAZ",
    "city": "La Paz",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "seller": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Tienda Don Pepe",
      "logoUrl": null
    },
    "offers": [
      {}
    ]
  }
}
```

### Errores

- **400**: `Máximo 500 favoritos` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Producto no encontrado`

---

<a id="get-users-me-favorites-ids"></a>

## `GET /users/me/favorites/ids`

**Ids de mis productos favoritos (para pintar los corazones)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Respuesta `200`

Tipo: [FavoriteIdsDto](esquemas.md#favoriteidsdto)

```json
{
  "productIds": [
    "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
  ]
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="post-users-me-favorites-sync"></a>

## `POST /users/me/favorites/sync`

**Subir los favoritos guardados en el teléfono**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Para migrar los favoritos locales al iniciar sesión. Se suman a los del servidor (no se borra nada). Devuelve los ids resultantes.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productIds` | string[] | sí | Favoritos guardados en el teléfono para subir al servidor (se suman, no reemplazan) |

Ejemplo:

```json
{
  "productIds": [
    "string"
  ]
}
```

### Respuesta `200`

Tipo: [FavoriteIdsDto](esquemas.md#favoriteidsdto)

```json
{
  "productIds": [
    "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
  ]
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="delete-users-me-favorites-productid"></a>

## `DELETE /users/me/favorites/{productId}`

**Quitar un producto de favoritos**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

`productId` = Product.id. Idempotente.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `productId` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Favorito eliminado"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
