# Portada

Destacados de la portada.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/home/featured`](#get-home-featured) | Público | Destacados de la portada (productos o tiendas) |

---

<a id="get-home-featured"></a>

## `GET /home/featured`

**Destacados de la portada (productos o tiendas)**

- **Acceso:** público (sin token).

Primero los destacados PAGADOS vigentes (`sponsored: true`, rotación diaria si hay más que el límite) y luego los más vistos de los últimos 7 días (`sponsored: false`). Filtros opcionales por departamento y ciudad. Cacheado 5 min.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `type` | query | `products` \| `stores` | no |  |
| `department` | query | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Filtra por departamento (y aplica tarifas de destacado departamentales) |
| `city` | query | string | no |  |
| `limit` | query | number | no |  |

### Respuesta `200`

```json
{
  "type": "products",
  "items": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Polera oversize",
      "price": "120",
      "imageUrls": [
        "https://cdn/x.webp"
      ],
      "department": "LA_PAZ",
      "city": "La Paz",
      "stockAvailable": 8,
      "viewCount": 340,
      "publishedAt": "2026-10-02T15:00:00.000Z",
      "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "seller": {
        "storeName": "Moda Andina",
        "logoUrl": null
      },
      "offers": [],
      "sponsored": true
    }
  ]
}
```

Con `type=stores` cada ítem tiene la forma `{"id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70", "storeName": "Moda Andina", "logoUrl": null, "bannerUrl": null, "department": "LA_PAZ", "city": "La Paz", "viewCount": 1200, "storeCategory": {"id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70", "name": "Ropa"}, "isVerified": true, "sponsored": false}`.

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
