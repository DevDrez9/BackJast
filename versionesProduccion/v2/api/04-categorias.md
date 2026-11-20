# Categorías

Árbol de categorías y subcategorías.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/categories`](#get-categories) | Público | Listar categorías con sus subcategorías |
| `POST` | [`/categories`](#post-categories) | JWT y rol `ADMIN` | Crear categoría |
| `POST` | [`/categories/{id}/subcategories`](#post-categories-id-subcategories) | JWT y rol `ADMIN` | Crear subcategoría dentro de una categoría |
| `PATCH` | [`/categories/{id}`](#patch-categories-id) | JWT y rol `ADMIN` | Editar categoría (nombre y/o imagen) |
| `DELETE` | [`/categories/{id}`](#delete-categories-id) | JWT y rol `ADMIN` | Eliminar categoría (soft delete) |
| `GET` | [`/categories/subcategories/{id}/measurement-fields`](#get-categories-subcategories-id-measurement-fields) | Público | Medidas de ropa que pide una subcategoría |
| `PATCH` | [`/categories/subcategories/{id}`](#patch-categories-subcategories-id) | JWT y rol `ADMIN` | Editar subcategoría (nombre, imagen y/o medidas requeridas) |
| `DELETE` | [`/categories/subcategories/{id}`](#delete-categories-subcategories-id) | JWT y rol `ADMIN` | Eliminar subcategoría (soft delete) |

---

<a id="get-categories"></a>

## `GET /categories`

**Listar categorías con sus subcategorías**

- **Acceso:** público (sin token).

Solo devuelve categorías y subcategorías no eliminadas. Respuesta cacheada 1 hora (se invalida al crear/editar/eliminar).

### Respuesta `200`

Tipo: [CategoryWithSubcategoriesDto](esquemas.md#categorywithsubcategoriesdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "requiresMeasurements": false,
    "name": "Electrónica",
    "imageUrl": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "subcategories": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "measurementFields": [
          "largo",
          "ancho_pecho"
        ],
        "name": "Smartphones",
        "imageUrl": null,
        "categoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "createdAt": "2026-09-30T14:00:00.000Z",
        "updatedAt": "2026-09-30T14:00:00.000Z",
        "deletedAt": null
      }
    ]
  }
]
```

---

<a id="post-categories"></a>

## `POST /categories`

**Crear categoría**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Para la imagen: subirla antes con `POST /storage/upload` (context=categories) y mandar la URL.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | sí |  |
| `imageUrl` | string | no |  |
| `requiresMeasurements` | boolean | no | true para "Ropa": los productos de tiendas de esta categoría deben traer medidas por talla — por defecto `false` |

Ejemplo:

```json
{
  "name": "Electrónica",
  "imageUrl": "https://.../categories/uuid.webp",
  "requiresMeasurements": true
}
```

### Respuesta `201`

Tipo: [CategoryEntity](esquemas.md#categoryentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "requiresMeasurements": false,
  "name": "Electrónica",
  "imageUrl": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **409**: `La categoría ya existe`

---

<a id="post-categories-id-subcategories"></a>

## `POST /categories/{id}/subcategories`

**Crear subcategoría dentro de una categoría**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | sí |  |
| `imageUrl` | string | no |  |
| `measurementFields` | string[] | no | Medidas obligatorias de esta prenda (en snake_case). Solo aplica si la categoría requiere medidas |

Ejemplo:

```json
{
  "name": "Smartphones",
  "imageUrl": "https://.../categories/uuid.webp",
  "measurementFields": [
    "largo",
    "ancho_pecho",
    "hombros",
    "largo_manga"
  ]
}
```

### Respuesta `201`

Tipo: [SubcategoryEntity](esquemas.md#subcategoryentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "measurementFields": [
    "largo",
    "ancho_pecho"
  ],
  "name": "Smartphones",
  "imageUrl": null,
  "categoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Categoría padre no encontrada`
- **409**: `La subcategoría ya existe en esta categoría`

---

<a id="patch-categories-id"></a>

## `PATCH /categories/{id}`

**Editar categoría (nombre y/o imagen)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Si cambia imageUrl, la imagen anterior se borra del storage.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | no |  |
| `imageUrl` | string | no |  |
| `requiresMeasurements` | boolean | no | true para "Ropa": los productos de tiendas de esta categoría deben traer medidas por talla — por defecto `false` |

Ejemplo:

```json
{
  "name": "Electrónica",
  "imageUrl": "https://.../categories/uuid.webp",
  "requiresMeasurements": true
}
```

### Respuesta `200`

Tipo: [CategoryEntity](esquemas.md#categoryentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "requiresMeasurements": false,
  "name": "Electrónica",
  "imageUrl": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Categoría no encontrada`
- **409**: `La categoría ya existe`

---

<a id="delete-categories-id"></a>

## `DELETE /categories/{id}`

**Eliminar categoría (soft delete)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Bloqueado si tiene productos ACTIVE en sus subcategorías o tiendas asociadas. Devuelve la categoría con deletedAt seteado.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [CategoryEntity](esquemas.md#categoryentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "requiresMeasurements": false,
  "name": "Electrónica",
  "imageUrl": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Categoría no encontrada`
- **409**: `No se puede eliminar la categoría porque tiene productos activos.` · `No se puede eliminar la categoría porque hay tiendas asociadas a ella.`

---

<a id="get-categories-subcategories-id-measurement-fields"></a>

## `GET /categories/subcategories/{id}/measurement-fields`

**Medidas de ropa que pide una subcategoría**

- **Acceso:** público (sin token).

`required` = medidas obligatorias por talla (si la categoría requiere medidas), `allowed` = todas las aceptadas. Úsalo para armar el formulario de `measurements` al crear un producto.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

```json
{
  "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "categoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "requiresMeasurements": true,
  "unit": "cm",
  "required": [
    "largo",
    "ancho_pecho",
    "hombros",
    "largo_manga"
  ],
  "allowed": [
    "largo",
    "ancho_pecho",
    "hombros",
    "largo_manga",
    "cintura",
    "cadera"
  ]
}
```

### Errores

- **404**: `Subcategoría no encontrada`

---

<a id="patch-categories-subcategories-id"></a>

## `PATCH /categories/subcategories/{id}`

**Editar subcategoría (nombre, imagen y/o medidas requeridas)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | no |  |
| `imageUrl` | string | no |  |
| `measurementFields` | string[] | no | Medidas obligatorias de esta prenda (en snake_case). Solo aplica si la categoría requiere medidas |

Ejemplo:

```json
{
  "name": "Smartphones",
  "imageUrl": "https://.../categories/uuid.webp",
  "measurementFields": [
    "largo",
    "ancho_pecho",
    "hombros",
    "largo_manga"
  ]
}
```

### Respuesta `200`

Tipo: [SubcategoryEntity](esquemas.md#subcategoryentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "measurementFields": [
    "largo",
    "ancho_pecho"
  ],
  "name": "Smartphones",
  "imageUrl": null,
  "categoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Subcategoría no encontrada`
- **409**: `El nombre ya existe en esta categoría`

---

<a id="delete-categories-subcategories-id"></a>

## `DELETE /categories/subcategories/{id}`

**Eliminar subcategoría (soft delete)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [SubcategoryEntity](esquemas.md#subcategoryentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "measurementFields": [
    "largo",
    "ancho_pecho"
  ],
  "name": "Smartphones",
  "imageUrl": null,
  "categoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Subcategoría no encontrada`
- **409**: `No se puede eliminar la subcategoría porque tiene productos activos.` · `No se puede eliminar la subcategoría porque hay tiendas asociadas a ella.`
