# Zonas de reparto

Zonas que escribe el admin, con su color: el comprador y la tienda eligen la suya (zona + pin, sin dirección escrita).

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery-zones`](#get-delivery-zones) | Público | Zonas de reparto para elegir |

---

<a id="get-delivery-zones"></a>

## `GET /delivery-zones`

**Zonas de reparto para elegir**

- **Acceso:** público (sin token).

Zonas activas que escribió el admin, con su color (`color`, `textColor`). El comprador elige la suya al guardar una dirección (`zoneId` + pin `lat/lng` + referencia) y la tienda al configurar su recojo (`pickupZoneId`). Filtra por `department` y `city`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `department` | query | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | query | string | no | Zonas de esa ciudad |

### Respuesta `200`

Tipo: [DeliveryZoneDto](esquemas.md#deliveryzonedto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "department": "LA_PAZ",
    "city": "La Paz",
    "area": "LA_PAZ:la paz el alto",
    "name": "Sopocachi",
    "code": "SOP",
    "color": "#E53935",
    "textColor": "#FFFFFF",
    "sortOrder": 0
  }
]
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
