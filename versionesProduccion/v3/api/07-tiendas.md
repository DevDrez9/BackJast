# Tiendas

Perfil y dirección de recojo de la tienda, catálogo, ranking, plan de suscripción y datos bancarios.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/stores/top-rated`](#get-stores-top-rated) | Público | Ranking de tiendas mejor calificadas (por ciudad o nacional) |
| `POST` | [`/stores/subscription/upgrade`](#post-stores-subscription-upgrade) | JWT y rol `SELLER` | Cambiar de plan de suscripción (genera QR de pago) |
| `PATCH` | [`/stores/bank-details`](#patch-stores-bank-details) | JWT y rol `SELLER` | Configurar / actualizar mi cuenta bancaria |
| `GET` | [`/stores/bank-details`](#get-stores-bank-details) | JWT y rol `SELLER` | Ver mi cuenta bancaria (enmascarada) |
| `GET` | [`/stores/subscription/plans`](#get-stores-subscription-plans) | Público | Planes de suscripción disponibles |
| `PATCH` | [`/stores/profile`](#patch-stores-profile) | JWT y rol `SELLER` | Editar el perfil público de mi tienda |
| `GET` | [`/stores/{sellerId}/catalog`](#get-stores-sellerid-catalog) | Público | Catálogo de una tienda por fecha de publicación |
| `GET` | [`/stores/{sellerId}`](#get-stores-sellerid) | Público | Perfil público de una tienda |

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

<a id="post-stores-subscription-upgrade"></a>

## `POST /stores/subscription/upgrade`

**Cambiar de plan de suscripción (genera QR de pago)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Genera un QR por el `monthlyCost` del plan elegido. El plan cambia recién cuando la pasarela confirma el pago por webhook (el vendedor recibe la notificación "Suscripción Actualizada"). Si no se paga en 1 hora el intento expira y se puede volver a pedir.

Los planes y precios disponibles se consultan en `GET /stores/subscription/plans`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí | El nuevo plan al que se desea cambiar |

Ejemplo:

```json
{
  "tierName": "PARTICULAR"
}
```

### Respuesta `201`

Tipo: [SubscriptionUpgradeResponseDto](esquemas.md#subscriptionupgraderesponsedto)

```json
{
  "message": "Pendiente de pago. Escanea el QR.",
  "qrData": {
    "qrImageBase64": "iVBORw0KGgoAAAANSUhEUgAA...",
    "expirationDate": "2026-09-30T14:15:00.000Z"
  },
  "transactionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Errores

- **400**: `Ya tienes un pago pendiente para este plan. Por favor, escanea el QR generado o espera a que expire.` · `{mensaje de error de la pasarela de pagos}` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Perfil de vendedor no encontrado` · `Plan de suscripción no válido`
- **500**: `No se pudo generar el QR de pago`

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

**Planes de suscripción disponibles**

- **Acceso:** público (sin token).

Del más barato al más caro. Montos (comisión, costos) como string decimal. Cacheado 5 min.

### Respuesta `200`

Tipo: [PublicSubscriptionPlanDto](esquemas.md#publicsubscriptionplandto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "tierName": "PARTICULAR",
    "salesLimitPerPeriod": 10,
    "activeProductsLimit": null,
    "commissionPercentage": "5",
    "monthlyCost": "0",
    "annualCost": "0"
  }
]
```

---

<a id="patch-stores-profile"></a>

## `PATCH /stores/profile`

**Editar el perfil público de mi tienda**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `SELLER`.

Nombre, logo, banner, descripción («Sobre la tienda»), categoría/subcategoría, departamento y ciudad, dirección de recojo (`pickup*`, obligatoria para vender) y respuesta automática del chat. Todos opcionales; mandar solo lo que cambia. Devuelve el perfil propio completo, incluidos recojo y respuesta automática (también en `GET /users/me` → `sellerProfile`). Las imágenes se suben antes con `POST /storage/upload` (context=profiles); las anteriores se borran del storage. La ciudad es la que usa el ranking `GET /stores/top-rated`.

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
| `pickupAddress` | string | no | Dirección donde el repartidor recoge los pedidos |
| `pickupReference` | string | no |  |
| `pickupLat` | number | no |  |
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
  "pickupAddress": "Calle Comercio #456, local 12",
  "pickupReference": "Galería Central, planta baja",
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
  "pickupAddress": "Calle Comercio #456, local 12",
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
