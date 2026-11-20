# Reseñas

Reseñas de compras y respuestas del vendedor.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/reviews/order/{orderId}`](#post-reviews-order-orderid) | JWT y rol `BUYER` | Reseñar una compra |
| `GET` | [`/reviews/product/{productId}`](#get-reviews-product-productid) | Público | Reseñas de un producto + promedio |
| `GET` | [`/reviews/seller/{sellerId}`](#get-reviews-seller-sellerid) | Público | Reseñas de una tienda (vendedor) + promedio |
| `GET` | [`/reviews/mine`](#get-reviews-mine) | JWT y rol `BUYER` | Mis reseñas |
| `PATCH` | [`/reviews/{id}`](#patch-reviews-id) | JWT y rol `BUYER` | Editar mi reseña |
| `DELETE` | [`/reviews/{id}`](#delete-reviews-id) | JWT y rol `ADMIN` | Ocultar una reseña (moderación) |
| `POST` | [`/reviews/{id}/reply`](#post-reviews-id-reply) | JWT y rol `SELLER` | Responder una reseña recibida (vendedor) |
| `DELETE` | [`/reviews/mine/{id}`](#delete-reviews-mine-id) | JWT y rol `BUYER` | Eliminar mi reseña (soft delete) |

---

<a id="post-reviews-order-orderid"></a>

## `POST /reviews/order/{orderId}`

**Reseñar una compra**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Solo el comprador de la orden y solo cuando el pago ya fue liberado (paymentStatus=RELEASED_TO_SELLER). Una reseña por orden (para siempre, aunque se elimine). El comentario pasa por un filtro: se rechazan insultos, enlaces y teléfonos (8+ dígitos).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `orderId` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `rating` | integer | sí | Calificación de 1 a 5 estrellas |
| `comment` | string | no | largo máx. 1000 |

Ejemplo:

```json
{
  "rating": 5,
  "comment": "Excelente producto y atención"
}
```

### Respuesta `201`

Tipo: [ReviewEntity](esquemas.md#reviewentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "rating": 5,
  "comment": "Excelente producto y atención",
  "sellerReply": null,
  "sellerRepliedAt": null,
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `Perfil de comprador no encontrado` · `No eres el comprador de esta orden` · `No puedes reseñar una orden antes de que el pago haya sido liberado al vendedor` · `Ya dejaste una reseña para esta orden` · `El comentario contiene contenido no permitido (lenguaje ofensivo, enlaces o datos de contacto)` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Orden no encontrada`

---

<a id="get-reviews-product-productid"></a>

## `GET /reviews/product/{productId}`

**Reseñas de un producto + promedio**

- **Acceso:** público (sin token).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `productId` | ruta | string | sí |  |
| `page` | query | integer | no |  |
| `limit` | query | integer | no | 1–50 |

### Respuesta `200`

Tipo: [ReviewListResponseDto](esquemas.md#reviewlistresponsedto)

```json
{
  "items": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "rating": 5,
      "comment": "Excelente",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "sellerReply": null,
      "sellerRepliedAt": null,
      "buyer": {}
    }
  ],
  "page": 1,
  "limit": 20,
  "averageRating": 4.5,
  "totalReviews": 10
}
```

### Errores

- **404**: `Producto no encontrado`

---

<a id="get-reviews-seller-sellerid"></a>

## `GET /reviews/seller/{sellerId}`

**Reseñas de una tienda (vendedor) + promedio**

- **Acceso:** público (sin token).

`sellerId` = SellerProfile.id.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `sellerId` | ruta | string | sí |  |
| `page` | query | integer | no |  |
| `limit` | query | integer | no | 1–50 |

### Respuesta `200`

Tipo: [ReviewListResponseDto](esquemas.md#reviewlistresponsedto)

```json
{
  "items": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "rating": 5,
      "comment": "Excelente",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "sellerReply": null,
      "sellerRepliedAt": null,
      "buyer": {}
    }
  ],
  "page": 1,
  "limit": 20,
  "averageRating": 4.5,
  "totalReviews": 10
}
```

### Errores

- **404**: `Vendedor no encontrado`

---

<a id="get-reviews-mine"></a>

## `GET /reviews/mine`

**Mis reseñas**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Excluye las eliminadas/ocultas. Cada reseña trae el producto reseñado (`product`), la talla comprada y la tienda.

### Respuesta `200`

Tipo: [MyReviewDto](esquemas.md#myreviewdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "rating": 5,
    "comment": "Excelente producto y atención",
    "sellerReply": null,
    "sellerRepliedAt": null,
    "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "product": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Polera oversize",
      "imageUrls": []
    },
    "size": "M",
    "seller": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "storeName": "Tienda Don Pepe",
      "logoUrl": null
    }
  }
]
```

### Errores

- **400**: `Perfil de comprador no encontrado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-reviews-id"></a>

## `PATCH /reviews/{id}`

**Editar mi reseña**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

Mandar `rating` y/o `comment`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `rating` | integer | no | Calificación de 1 a 5 estrellas |
| `comment` | string | no | largo máx. 1000 |

Ejemplo:

```json
{
  "rating": 5,
  "comment": "Excelente producto y atención"
}
```

### Respuesta `200`

Tipo: [ReviewEntity](esquemas.md#reviewentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "rating": 5,
  "comment": "Excelente producto y atención",
  "sellerReply": null,
  "sellerRepliedAt": null,
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `No puedes editar una reseña eliminada` · `No enviaste ningún cambio (rating o comment)` · `El comentario contiene contenido no permitido (lenguaje ofensivo, enlaces o datos de contacto)` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres el autor de esta reseña`
- **404**: `Reseña no encontrada`

---

<a id="delete-reviews-id"></a>

## `DELETE /reviews/{id}`

**Ocultar una reseña (moderación)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [ReviewEntity](esquemas.md#reviewentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "rating": 5,
  "comment": "Excelente producto y atención",
  "sellerReply": null,
  "sellerRepliedAt": null,
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `La reseña ya estaba oculta`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Reseña no encontrada`

---

<a id="post-reviews-id-reply"></a>

## `POST /reviews/{id}/reply`

**Responder una reseña recibida (vendedor)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Una sola respuesta por reseña (no se puede editar). Pasa por el mismo filtro de contenido.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reply` | string | sí | largo máx. 1000 |

Ejemplo:

```json
{
  "reply": "Gracias por tu compra, lamentamos el inconveniente..."
}
```

### Respuesta `201`

Tipo: [ReviewEntity](esquemas.md#reviewentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "rating": 5,
  "comment": "Excelente producto y atención",
  "sellerReply": null,
  "sellerRepliedAt": null,
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `No puedes responder una reseña eliminada` · `Ya respondiste esta reseña` · `La respuesta no puede estar vacía` · `La respuesta contiene contenido no permitido (lenguaje ofensivo, enlaces o datos de contacto)` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres el vendedor de esta reseña`
- **404**: `Reseña no encontrada`

---

<a id="delete-reviews-mine-id"></a>

## `DELETE /reviews/mine/{id}`

**Eliminar mi reseña (soft delete)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `BUYER`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [ReviewEntity](esquemas.md#reviewentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "rating": 5,
  "comment": "Excelente producto y atención",
  "sellerReply": null,
  "sellerRepliedAt": null,
  "orderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `La reseña ya estaba eliminada`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `No eres el autor de esta reseña`
- **404**: `Reseña no encontrada`
