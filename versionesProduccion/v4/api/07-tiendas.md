# Tiendas

Perfil y ubicación de recojo (zona + pin) de la tienda, catálogo, ranking, plan de suscripción y datos bancarios.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/stores/me/earnings`](#get-stores-me-earnings) | JWT y rol `SELLER` | Ingresos y ganancia real de mi tienda (solo el dueño) |
| `GET` | [`/stores/top-rated`](#get-stores-top-rated) | Público | Ranking de tiendas mejor calificadas (por ciudad o nacional) |
| `PATCH` | [`/stores/bank-details`](#patch-stores-bank-details) | JWT y rol `SELLER` | Configurar / actualizar mi cuenta bancaria |
| `GET` | [`/stores/bank-details`](#get-stores-bank-details) | JWT y rol `SELLER` | Ver mi cuenta bancaria (enmascarada) |
| `GET` | [`/stores/subscription/plans`](#get-stores-subscription-plans) | Público | Planes de suscripción disponibles (alias de GET /plans) |
| `PATCH` | [`/stores/profile`](#patch-stores-profile) | JWT y rol `SELLER` | Editar el perfil público de mi tienda |
| `GET` | [`/stores/{sellerId}/catalog`](#get-stores-sellerid-catalog) | Público | Catálogo de una tienda por fecha de publicación |
| `GET` | [`/stores/{sellerId}`](#get-stores-sellerid) | Público | Perfil público de una tienda |

---

<a id="get-stores-me-earnings"></a>

## `GET /stores/me/earnings`

**Ingresos y ganancia real de mi tienda (solo el dueño)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Resumen de la sección de ingresos: ventas brutas, comisión, ingreso neto, inversión (valor de compra de lo vendido) y **ganancia real = neto − inversión**, con margen. Cuenta las órdenes pagadas (HELD_IN_ESCROW, PROCESSING_PAYOUT, RELEASED_TO_SELLER, DISPUTED) por fecha de pago; las reembolsadas no cuentan. El delivery no es ingreso de la tienda.

La inversión se copia del `costPrice` del producto al momento de la venta (cambiarlo después no altera ventas pasadas). Las ventas de productos sin costo cargado no entran en `profit`: se informan en `ordersWithoutCost` / `netWithoutCost`.

`byStatus` separa lo liberado, lo retenido en escrow y lo que está en disputa; `series` agrupa por día o mes (hora de Bolivia) y `topProducts` son los 10 productos con más ganancia. Por defecto: últimos 30 días.

**Beneficio de suscripción:** solo para planes con `hasEarningsReport` (ver `benefits` en GET /plans). Sin el beneficio responde 403.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `from` | query | string | no | Desde (fecha de pago). `YYYY-MM-DD` = desde las 00:00 de ese día en hora de Bolivia. Por defecto: hace 30 días. |
| `to` | query | string | no | Hasta (fecha de pago). `YYYY-MM-DD` = hasta las 23:59 de ese día en hora de Bolivia. Por defecto: ahora. Rango máximo: 366 días. |
| `groupBy` | query | `day` \| `month` | no | Agrupación de la serie (`series`), en hora de Bolivia |

### Respuesta `200`

Tipo: [EarningsResponseDto](esquemas.md#earningsresponsedto)

```json
{
  "from": "2026-10-01T04:00:00.000Z",
  "to": "2026-11-01T03:59:59.999Z",
  "groupBy": "day",
  "timezone": "America/La_Paz",
  "currency": "BOB",
  "totals": {
    "orders": 42,
    "units": 57,
    "grossSales": "8400",
    "commission": "420",
    "netAmount": "7980",
    "costAmount": "5100",
    "profit": "2690",
    "marginPercent": "34.53",
    "ordersWithoutCost": 3,
    "netWithoutCost": "190"
  },
  "byStatus": {
    "released": {},
    "held": {},
    "disputed": {}
  },
  "series": [
    {
      "orders": 42,
      "units": 57,
      "grossSales": "8400",
      "commission": "420",
      "netAmount": "7980",
      "costAmount": "5100",
      "profit": "2690",
      "marginPercent": "34.53",
      "ordersWithoutCost": 3,
      "netWithoutCost": "190",
      "period": "2026-10-05"
    }
  ],
  "topProducts": [
    {
      "orders": 42,
      "units": 57,
      "grossSales": "8400",
      "commission": "420",
      "netAmount": "7980",
      "costAmount": "5100",
      "profit": "2690",
      "marginPercent": "34.53",
      "ordersWithoutCost": 3,
      "netWithoutCost": "190",
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Samsung Galaxy S23",
      "imageUrl": null
    }
  ]
}
```

### Errores

- **400**: `Rango de fechas inválido` · `El rango máximo es de 366 días` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción` · `Solo el dueño de la tienda puede ver los ingresos y la ganancia` · `El reporte de ganancias es un beneficio de suscripción. Mejora tu plan para verlo.`

---

<a id="get-stores-top-rated"></a>

## `GET /stores/top-rated`

**Ranking de tiendas mejor calificadas (por ciudad o nacional)**

- **Acceso:** público (sin token).

Solo tiendas con KYC APPROVED y al menos 3 reseñas visibles. Orden: averageRating desc, luego totalReviews desc. `city` es opcional: sin ella es el ranking nacional (o del `department`). La ciudad se compara exacta, sin distinguir mayúsculas, con la ciudad que cada tienda configura en `PATCH /stores/profile`. Cacheado 5 min.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `city` | query | string | no | Ciudad donde buscar las tiendas. Sin ciudad: ranking nacional (o del departamento si se envía) |
| `department` | query | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Departamento opcional |
| `limit` | query | integer | no | Límite de resultados |

### Respuesta `200`

Tipo: [TopRatedStoreDto](esquemas.md#topratedstoredto)[]

```json
[
  {
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "storeName": "Tienda Don Pepe",
    "logoUrl": null,
    "city": "La Paz",
    "department": "LA_PAZ",
    "averageRating": 4.7,
    "totalReviews": 12
  }
]
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).

---

<a id="patch-stores-bank-details"></a>

## `PATCH /stores/bank-details`

**Configurar / actualizar mi cuenta bancaria**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Los 3 datos sensibles se guardan cifrados. Es requisito para publicar productos y para recibir los payouts.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `bankName` | string | sí |  |
| `bankAccount` | string | sí | Se guarda cifrado |
| `bankCode` | string | sí | Código del banco para la transferencia. Se guarda cifrado |
| `accountNumber` | string | sí | Cuenta destino de los payouts. Obligatoria antes de publicar productos. Se guarda cifrada |

Ejemplo:

```json
{
  "bankName": "Banco Nacional de Bolivia",
  "bankAccount": "1000123456789",
  "bankCode": "1001",
  "accountNumber": "1000123456789"
}
```

### Respuesta `200`

Tipo: [BankDetailsUpdatedDto](esquemas.md#bankdetailsupdateddto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "bankName": "Banco Nacional de Bolivia",
  "bankAccount": "a1b2c3..."
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Perfil de vendedor no encontrado`

---

<a id="get-stores-bank-details"></a>

## `GET /stores/bank-details`

**Ver mi cuenta bancaria (enmascarada)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Devuelve los últimos 4 dígitos con prefijo `****`. Campos en null si nunca se configuró.

### Respuesta `200`

Tipo: [BankDetailsMaskedDto](esquemas.md#bankdetailsmaskeddto)

```json
{
  "bankName": "Banco Nacional de Bolivia",
  "bankAccount": "****4321",
  "bankCode": "****1001",
  "accountNumber": "****4321"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Perfil de vendedor no encontrado`

---

<a id="get-stores-subscription-plans"></a>

## `GET /stores/subscription/plans`

**Planes de suscripción disponibles (alias de GET /plans)**

- **Acceso:** público (sin token).

Cada plan con sus `options` activas (NONE / MONTHLY / ANNUAL: precio y comisión). Para suscribirse: `POST /stores/me/subscription`. Cacheado 5 min.

### Respuesta `200`

Tipo: [PublicSubscriptionPlanDto](esquemas.md#publicsubscriptionplandto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "PRO",
    "name": "Tienda Pro",
    "description": null,
    "isActive": true,
    "isPublic": true,
    "isDefault": false,
    "salesLimitPerPeriod": 50,
    "activeProductsLimit": null,
    "fallbackPlanId": null,
    "hasEarningsReport": true,
    "hasLivesWithoutVerification": false,
    "featuredEverySales": 100,
    "featuredRewardDays": 7,
    "sortOrder": 0,
    "options": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "billingPeriod": "MONTHLY",
        "price": "49",
        "commissionPercentage": "4",
        "isActive": true,
        "createdAt": "2026-09-30T14:00:00.000Z",
        "updatedAt": "2026-09-30T14:00:00.000Z"
      }
    ],
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "benefits": [
      {
        "code": "FEATURED_EVERY_SALES",
        "label": "1 producto destacado gratis (7 días) cada 100 ventas",
        "comingSoon": false
      }
    ]
  }
]
```

---

<a id="patch-stores-profile"></a>

## `PATCH /stores/profile`

**Editar el perfil público de mi tienda**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Nombre, logo, banner, descripción («Sobre la tienda»), categoría/subcategoría, departamento y ciudad, ubicación de recojo (zona + pin) (`pickup*`, obligatoria para vender) y respuesta automática del chat. Todos opcionales; mandar solo lo que cambia. Devuelve el perfil propio completo, incluidos recojo y respuesta automática (también en `GET /users/me` → `sellerProfile`). Las imágenes se suben antes con `POST /storage/upload` (context=profiles); las anteriores se borran del storage. La ciudad es la que usa el ranking `GET /stores/top-rated`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `storeName` | string | no | Nombre público de la tienda (único) — largo mín. 3, largo máx. 60 |
| `logoUrl` | string | no | Subir antes con POST /storage/upload (context=profiles) |
| `bannerUrl` | string | no |  |
| `description` | string | no | «Sobre la tienda» (perfil público). Cadena vacía = quitarla — largo máx. 1000 |
| `storeCategoryId` | string | no | Categoría principal de la tienda |
| `storeSubcategoryId` | string | no | Subcategoría principal; debe pertenecer a storeCategoryId |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no | Ciudad de la tienda (la usa el ranking de tiendas por ciudad) |
| `pickupZoneId` | string | no | Zona de recojo (GET /delivery-zones). Fija también department y city de la tienda |
| `pickupReference` | string | no | Referencia corta para el repartidor |
| `pickupLat` | number | no | Pin de recojo (obligatorio para vender) |
| `pickupLng` | number | no |  |
| `pickupPhone` | string | no |  |
| `pickupHours` | string | no |  |
| `autoReplyEnabled` | boolean | no | Enviar un mensaje automático con los detalles del producto al iniciar una conversación — por defecto `true` |
| `autoReplyTemplate` | string | no | Texto extra del mensaje automático. Variables: {tienda}, {producto}, {precio} |

Ejemplo:

```json
{
  "storeName": "Tienda Don Pepe",
  "logoUrl": "http://localhost:3003/uploads/profiles/logo.webp",
  "bannerUrl": "http://localhost:3003/uploads/profiles/banner.webp",
  "description": "Ropa urbana importada. Envíos a todo el país.",
  "storeCategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "storeSubcategoryId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "department": "LA_PAZ",
  "city": "La Paz",
  "pickupZoneId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "pickupReference": "Galería Central, planta baja, puesto 12",
  "pickupLat": -16.4957,
  "pickupLng": -68.1336,
  "pickupPhone": "70000000",
  "pickupHours": "Lun a Sáb 9:00–19:00",
  "autoReplyEnabled": true,
  "autoReplyTemplate": "¡Hola! Gracias por escribir a {tienda}. Un encargado te responderá pronto."
}
```

### Respuesta `200`

Tipo: [StoreProfileDto](esquemas.md#storeprofiledto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "storeName": "Tienda Don Pepe",
  "logoUrl": null,
  "bannerUrl": null,
  "description": "Ropa urbana importada.",
  "department": "LA_PAZ",
  "city": "La Paz",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "storeCategory": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Electrónica"
  },
  "storeSubcategory": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Electrónica"
  },
  "kycStatus": "APPROVED",
  "viewCount": 340,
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
  "pickupPhone": "70000000",
  "pickupHours": "Lun a Sáb 9:00–19:00",
  "pickupLat": "-16.495700",
  "pickupLng": "-68.133600",
  "autoReplyEnabled": true,
  "autoReplyTemplate": null
}
```

### Errores

- **400**: `No enviaste ningún cambio` · `La subcategoría no pertenece a la categoría de la tienda` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Perfil de vendedor no encontrado` · `Categoría no encontrada` · `Subcategoría no encontrada`
- **409**: `Ya existe una tienda con ese nombre`

---

<a id="get-stores-sellerid-catalog"></a>

## `GET /stores/{sellerId}/catalog`

**Catálogo de una tienda por fecha de publicación**

- **Acceso:** público (sin token).

Productos ACTIVE de la tienda, más recientes primero (`publishedAt` desc). Cada producto trae su `publishedAt` para mostrar la fecha. Con `groupBy=day` devuelve `groups: [{ date: "2026-09-28", products: [...] }]` (hora de Bolivia). Scroll infinito con `nextCursor`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `sellerId` | ruta | string | sí |  |
| `cursor` | query | string | no | `nextCursor` de la página anterior (scroll infinito) |
| `limit` | query | integer | no |  |
| `groupBy` | query | `day` | no | `day` = agrupa los productos por día de publicación (hora de Bolivia) |

### Respuesta `200`

Tipo: [StoreCatalogResponseDto](esquemas.md#storecatalogresponsedto)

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
      ]
    }
  ],
  "groups": [
    {
      "date": "2026-09-28",
      "products": [
        {}
      ]
    }
  ],
  "nextCursor": null
}
```

### Errores

- **400**: `Cursor inválido` · Error de validación de DTO (message: string[])
- **404**: `Tienda no encontrada`

---

<a id="get-stores-sellerid"></a>

## `GET /stores/{sellerId}`

**Perfil público de una tienda**

- **Acceso:** público (sin token).

`sellerId` = SellerProfile.id (p. ej. `product.sellerId`). Incluye rating promedio, total de reseñas y productos activos. Los productos se listan con `GET /products?sellerId=` y las reseñas con `GET /reviews/seller/:sellerId`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `sellerId` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [PublicStoreDto](esquemas.md#publicstoredto)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "storeName": "Tienda Don Pepe",
  "logoUrl": null,
  "bannerUrl": null,
  "description": "Ropa urbana importada.",
  "department": "LA_PAZ",
  "city": "La Paz",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "storeCategory": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Electrónica"
  },
  "storeSubcategory": {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "name": "Electrónica"
  },
  "isVerified": true,
  "averageRating": 4.6,
  "totalReviews": 25,
  "activeProducts": 14,
  "viewCount": 340
}
```

### Errores

- **404**: `Tienda no encontrada`
