# Productos

Catálogo: búsqueda pública y gestión del vendedor.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/products`](#get-products) | Público | Buscar / listar productos del catálogo |
| `POST` | [`/products`](#post-products) | JWT y rol `SELLER` | Publicar un producto |
| `GET` | [`/products/mine`](#get-products-mine) | JWT y rol `SELLER` | Mis productos (todos los estados) |
| `GET` | [`/products/{id}`](#get-products-id) | Público | Detalle de un producto |
| `PATCH` | [`/products/{id}`](#patch-products-id) | JWT y rol `SELLER` | Editar mi producto |
| `DELETE` | [`/products/{id}`](#delete-products-id) | JWT y rol `SELLER` | Eliminar mi producto |
| `POST` | [`/products/reindex`](#post-products-reindex) | JWT y rol `ADMIN` | Reindexar el catálogo en MeiliSearch |
| `PATCH` | [`/products/{id}/status`](#patch-products-id-status) | JWT y rol `SELLER` | Pausar o reactivar mi producto |

---

<a id="get-products"></a>

## `GET /products`

**Buscar / listar productos del catálogo**

- **Acceso:** público (sin token).

Solo productos ACTIVE y no eliminados. Orden: `sort=recent` (por defecto, fecha de publicación desc) o `sort=popular` (más vistos). Con `sellerId` = catálogo de la tienda, más recientes primero.

**Paginación:** `page`+`limit` (offset) o `cursor`=id del último producto recibido (scroll infinito; ignora page). Si MeiliSearch está habilitado y viene `q`, la búsqueda la resuelve Meili (orden por relevancia, `total` estimado).

**Precio final:** si `offers[0]` existe, aplicar el descuento: PERCENTAGE → price × (1 − discountValue/100); FIXED_AMOUNT → price − discountValue (mínimo 1 Bs).

Con `sellerId` lista los productos activos de una tienda (página pública de la tienda). Respuesta cacheada 15 s.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `q` | query | string | no | Búsqueda de texto en título o descripción |
| `department` | query | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | query | string | no | Coincidencia parcial, sin distinguir mayúsculas |
| `categoryId` | query | string | no | Trae productos de todas las subcategorías de esa categoría (se ignora si viene subcategoryId) |
| `subcategoryId` | query | string | no |  |
| `sellerId` | query | string | no | Solo productos de esta tienda (SellerProfile.id). Página de tienda |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |
| `cursor` | query | string | no | Id del último producto de la página anterior (scroll infinito). Si viene, se ignora page |
| `sort` | query | `recent` \| `popular` | no | `recent` = fecha de publicación (más recientes primero). `popular` = más vistos. Con `q` y Meilisearch, sin sort ordena por relevancia. |

### Respuesta `200`

Tipo: [ProductSearchResponseDto](esquemas.md#productsearchresponsedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Samsung Galaxy S23",
      "description": "Teléfono nuevo de 256GB",
      "price": "5500.5",
      "stockAvailable": 10,
      "stockReserved": 0,
      "imageUrls": [
        "http://localhost:3003/uploads/products/uuid.webp"
      ],
      "measurements": {
        "unit": "cm",
        "sizes": {
          "M": {
            "largo": 70,
            "ancho_pecho": 51,
            "hombros": 44,
            "largo_manga": 21
          }
        }
      },
      "publishedAt": "2026-09-30T14:00:00.000Z",
      "viewCount": 120,
      "department": "LA_PAZ",
      "city": "El Alto",
      "status": "ACTIVE",
      "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null,
      "seller": {},
      "subcategory": {},
      "offers": [
        {}
      ]
    }
  ],
  "total": 120,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).

---

<a id="post-products"></a>

## `POST /products`

**Publicar un producto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Requisitos del vendedor: kycStatus=APPROVED y cuenta bancaria configurada (`PATCH /stores/bank-details`). Respeta el límite de productos activos del plan. Las imágenes (máx. 5) se suben antes con `POST /storage/upload-multiple` (context=products).

`costPrice` (opcional) = valor de compra / capital por unidad: es privado del dueño y permite ver la ganancia real (`unitProfit` en la respuesta, `profit` en `GET /orders/my-sales` y `GET /stores/me/earnings`).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | number | sí |  |
| `costPrice` | object | no | Valor de compra / capital invertido por unidad (Bs). PRIVADO: solo lo ve el dueño de la tienda; no sale en el catálogo. Sirve para calcular la ganancia real (`GET /stores/me/earnings`, `GET /orders/my-sales`). Opcional; `null` lo borra. — puede ser `null` |
| `stockAvailable` | integer | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | no | Medidas de ropa por talla, en cm. OBLIGATORIO si la categoría de la tienda requiere medidas (p. ej. Ropa). Las medidas exigidas dependen de la subcategoría: `GET /categories/subcategories/:id/measurement-fields`. |

Ejemplo:

```json
{
  "title": "Samsung Galaxy S23",
  "description": "Teléfono nuevo de 256GB",
  "price": 5500.5,
  "costPrice": 4200,
  "stockAvailable": 10,
  "department": "LA_PAZ",
  "city": "El Alto",
  "subcategoryId": "uuid-subcategoria",
  "imageUrls": [
    "http://localhost:3003/img1.webp"
  ],
  "measurements": {
    "unit": "cm",
    "sizes": {
      "S": {
        "largo": 68,
        "ancho_pecho": 48,
        "hombros": 42,
        "largo_manga": 20
      },
      "M": {
        "largo": 70,
        "ancho_pecho": 51,
        "hombros": 44,
        "largo_manga": 21
      }
    },
    "notes": "Medidas tomadas con la prenda plana"
  }
}
```

### Respuesta `201`

Tipo: [OwnerProductDto](esquemas.md#ownerproductdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "title": "Samsung Galaxy S23",
  "description": "Teléfono nuevo de 256GB",
  "price": "5500.5",
  "stockAvailable": 10,
  "stockReserved": 0,
  "imageUrls": [
    "http://localhost:3003/uploads/products/uuid.webp"
  ],
  "measurements": {
    "unit": "cm",
    "sizes": {
      "M": {
        "largo": 70,
        "ancho_pecho": 51,
        "hombros": 44,
        "largo_manga": 21
      }
    }
  },
  "publishedAt": "2026-09-30T14:00:00.000Z",
  "viewCount": 120,
  "department": "LA_PAZ",
  "city": "El Alto",
  "status": "ACTIVE",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "subcategory": {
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
  },
  "costPrice": "4200",
  "commissionPercentage": "5",
  "unitNet": "5225.48",
  "unitProfit": "1025.48",
  "marginPercent": "18.64"
}
```

### Errores

- **400**: `Debes tener el KYC aprobado antes de publicar productos.` · `Debes configurar una cuenta bancaria antes de publicar productos.` · `Has alcanzado el límite de productos activos de tu plan actual` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Perfil de vendedor no encontrado` · `Subcategoría no encontrada o inválida`

---

<a id="get-products-mine"></a>

## `GET /products/mine`

**Mis productos (todos los estados)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Productos del vendedor autenticado: ACTIVE, PAUSED y BANNED (no los eliminados). Más recientes primero. Filtro opcional `status`. Cada producto trae su valor de compra (`costPrice`) y la ganancia por unidad (`unitNet`, `unitProfit`, `marginPercent`, tras la comisión del plan).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `ACTIVE` \| `PAUSED` \| `BANNED` | no | Filtrar por estado (sin valor: todos) |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [MyProductsResponseDto](esquemas.md#myproductsresponsedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Samsung Galaxy S23",
      "description": "Teléfono nuevo de 256GB",
      "price": "5500.5",
      "stockAvailable": 10,
      "stockReserved": 0,
      "imageUrls": [
        "http://localhost:3003/uploads/products/uuid.webp"
      ],
      "measurements": {
        "unit": "cm",
        "sizes": {
          "M": {
            "largo": 70,
            "ancho_pecho": 51,
            "hombros": 44,
            "largo_manga": 21
          }
        }
      },
      "publishedAt": "2026-09-30T14:00:00.000Z",
      "viewCount": 120,
      "department": "LA_PAZ",
      "city": "El Alto",
      "status": "ACTIVE",
      "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null,
      "subcategory": {},
      "offers": [
        {}
      ],
      "costPrice": "4200",
      "commissionPercentage": "5",
      "unitNet": "5225.48",
      "unitProfit": "1025.48",
      "marginPercent": "18.64"
    }
  ],
  "total": 12,
  "page": 1,
  "limit": 20
}
```

### Errores

- **400**: `Perfil de vendedor no encontrado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="get-products-id"></a>

## `GET /products/{id}`

**Detalle de un producto**

- **Acceso:** público (sin token).

Incluye vendedor (nombre y ubicación), subcategoría con su categoría y la oferta activa (offers[0] si existe). Cacheado 15 s.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [ProductDetailDto](esquemas.md#productdetaildto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "title": "Samsung Galaxy S23",
  "description": "Teléfono nuevo de 256GB",
  "price": "5500.5",
  "stockAvailable": 10,
  "stockReserved": 0,
  "imageUrls": [
    "http://localhost:3003/uploads/products/uuid.webp"
  ],
  "measurements": {
    "unit": "cm",
    "sizes": {
      "M": {
        "largo": 70,
        "ancho_pecho": 51,
        "hombros": 44,
        "largo_manga": 21
      }
    }
  },
  "publishedAt": "2026-09-30T14:00:00.000Z",
  "viewCount": 120,
  "department": "LA_PAZ",
  "city": "El Alto",
  "status": "ACTIVE",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "seller": {
    "storeName": "Tienda Don Pepe",
    "logoUrl": null,
    "department": "LA_PAZ",
    "city": "La Paz"
  },
  "subcategory": {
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
    "deletedAt": null,
    "category": {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "requiresMeasurements": false,
      "name": "Electrónica",
      "imageUrl": null,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null
    }
  },
  "offers": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "discountType": "PERCENTAGE",
      "discountValue": "15",
      "startsAt": "2026-09-30T14:00:00.000Z",
      "endsAt": "2026-10-15T23:59:59.000Z",
      "salesLimit": 50,
      "unitsSold": 0,
      "status": "ACTIVE",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null
    }
  ]
}
```

### Errores

- **404**: `Producto no encontrado o no disponible`

---

<a id="patch-products-id"></a>

## `PATCH /products/{id}`

**Editar mi producto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Todos los campos opcionales (mismas reglas que al crear). Mandar solo lo que cambia. `costPrice: null` borra el valor de compra; cambiarlo no altera las ventas ya hechas (cada venta guarda el costo de su momento).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | no |  |
| `description` | string | no |  |
| `price` | number | no |  |
| `costPrice` | object | no | Valor de compra / capital invertido por unidad (Bs). PRIVADO: solo lo ve el dueño de la tienda; no sale en el catálogo. Sirve para calcular la ganancia real (`GET /stores/me/earnings`, `GET /orders/my-sales`). Opcional; `null` lo borra. — puede ser `null` |
| `stockAvailable` | integer | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `subcategoryId` | string | no |  |
| `imageUrls` | string[] | no |  |
| `measurements` | object | no | Medidas de ropa por talla, en cm. OBLIGATORIO si la categoría de la tienda requiere medidas (p. ej. Ropa). Las medidas exigidas dependen de la subcategoría: `GET /categories/subcategories/:id/measurement-fields`. |

Ejemplo:

```json
{
  "title": "Samsung Galaxy S23",
  "description": "Teléfono nuevo de 256GB",
  "price": 5500.5,
  "costPrice": 4200,
  "stockAvailable": 10,
  "department": "LA_PAZ",
  "city": "El Alto",
  "subcategoryId": "uuid-subcategoria",
  "imageUrls": [
    "http://localhost:3003/img1.webp"
  ],
  "measurements": {
    "unit": "cm",
    "sizes": {
      "S": {
        "largo": 68,
        "ancho_pecho": 48,
        "hombros": 42,
        "largo_manga": 20
      },
      "M": {
        "largo": 70,
        "ancho_pecho": 51,
        "hombros": 44,
        "largo_manga": 21
      }
    },
    "notes": "Medidas tomadas con la prenda plana"
  }
}
```

### Respuesta `200`

Tipo: [OwnerProductDto](esquemas.md#ownerproductdto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "title": "Samsung Galaxy S23",
  "description": "Teléfono nuevo de 256GB",
  "price": "5500.5",
  "stockAvailable": 10,
  "stockReserved": 0,
  "imageUrls": [
    "http://localhost:3003/uploads/products/uuid.webp"
  ],
  "measurements": {
    "unit": "cm",
    "sizes": {
      "M": {
        "largo": 70,
        "ancho_pecho": 51,
        "hombros": 44,
        "largo_manga": 21
      }
    }
  },
  "publishedAt": "2026-09-30T14:00:00.000Z",
  "viewCount": 120,
  "department": "LA_PAZ",
  "city": "El Alto",
  "status": "ACTIVE",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "subcategory": {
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
  },
  "costPrice": "4200",
  "commissionPercentage": "5",
  "unitNet": "5225.48",
  "unitProfit": "1025.48",
  "marginPercent": "18.64"
}
```

### Errores

- **400**: `Perfil de vendedor no encontrado` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Producto no encontrado o no te pertenece` · `Subcategoría no encontrada o inválida`

---

<a id="delete-products-id"></a>

## `DELETE /products/{id}`

**Eliminar mi producto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Baja definitiva (soft delete): sale del catálogo y de "mis productos", se cancelan sus ofertas activas, se quita de los carritos y se borran sus imágenes. Las órdenes existentes no se tocan. Para ocultarlo temporalmente usar `PATCH /products/:id/status` con PAUSED.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [ProductWithSubcategoryDto](esquemas.md#productwithsubcategorydto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "title": "Samsung Galaxy S23",
  "description": "Teléfono nuevo de 256GB",
  "price": "5500.5",
  "stockAvailable": 10,
  "stockReserved": 0,
  "imageUrls": [
    "http://localhost:3003/uploads/products/uuid.webp"
  ],
  "measurements": {
    "unit": "cm",
    "sizes": {
      "M": {
        "largo": 70,
        "ancho_pecho": 51,
        "hombros": 44,
        "largo_manga": 21
      }
    }
  },
  "publishedAt": "2026-09-30T14:00:00.000Z",
  "viewCount": 120,
  "department": "LA_PAZ",
  "city": "El Alto",
  "status": "ACTIVE",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "subcategory": {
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
}
```

### Errores

- **400**: `Perfil de vendedor no encontrado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Producto no encontrado o no te pertenece`

---

<a id="post-products-reindex"></a>

## `POST /products/reindex`

**Reindexar el catálogo en MeiliSearch**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Respuesta `201`

Tipo: [MessageResponseDto](esquemas.md#messageresponsedto)

```json
{
  "message": "Se reindexaron 120 productos en MeiliSearch"
}
```

### Errores

- **400**: `MeiliSearch no está habilitado`
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-products-id-status"></a>

## `PATCH /products/{id}/status`

**Pausar o reactivar mi producto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

PAUSED lo oculta del catálogo sin perder nada (imágenes, stock, reseñas). ACTIVE lo vuelve a publicar y exige lo mismo que publicar: KYC aprobado, cuenta bancaria y cupo en el plan. Un producto BANNED por la plataforma no se puede reactivar.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `ACTIVE` \| `PAUSED` | sí | ACTIVE = publicar/reactivar · PAUSED = ocultar temporalmente |

Ejemplo:

```json
{
  "status": "PAUSED"
}
```

### Respuesta `200`

Tipo: [ProductWithSubcategoryDto](esquemas.md#productwithsubcategorydto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "title": "Samsung Galaxy S23",
  "description": "Teléfono nuevo de 256GB",
  "price": "5500.5",
  "stockAvailable": 10,
  "stockReserved": 0,
  "imageUrls": [
    "http://localhost:3003/uploads/products/uuid.webp"
  ],
  "measurements": {
    "unit": "cm",
    "sizes": {
      "M": {
        "largo": 70,
        "ancho_pecho": 51,
        "hombros": 44,
        "largo_manga": 21
      }
    }
  },
  "publishedAt": "2026-09-30T14:00:00.000Z",
  "viewCount": 120,
  "department": "LA_PAZ",
  "city": "El Alto",
  "status": "ACTIVE",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "subcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null,
  "subcategory": {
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
}
```

### Errores

- **400**: `Perfil de vendedor no encontrado` · `Este producto fue bloqueado por la plataforma y no se puede reactivar` · `Debes tener el KYC aprobado antes de publicar productos.` · `Debes configurar una cuenta bancaria antes de publicar productos.` · `Has alcanzado el límite de productos activos de tu plan actual` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Producto no encontrado o no te pertenece`
