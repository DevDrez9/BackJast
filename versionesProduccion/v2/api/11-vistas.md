# Vistas (analytics)

Conteo de vistas de productos y tiendas.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/analytics/views`](#post-analytics-views) | Público | Registrar una vista (clic) de producto o tienda |

---

<a id="post-analytics-views"></a>

## `POST /analytics/views`

**Registrar una vista (clic) de producto o tienda**

- **Acceso:** público (sin token).
- **Rate limit:** 60 solicitudes / minuto (además del global de 100 req/min por IP).

Llamar cada vez que el usuario abre un producto o una tienda. Público (el token es opcional). Se cuenta 1 vista por visitante cada 30 min; las vistas del dueño y sus encargados no cuentan. Las vistas alimentan `viewCount`, `sort=popular` y los destacados de la portada (`GET /home/featured`).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `type` | `PRODUCT` \| `STORE` | sí |  |
| `id` | string | sí | Product.id o SellerProfile.id |

Ejemplo:

```json
{
  "type": "PRODUCT",
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `200`

```json
{
  "counted": true
}
```

`counted: false` si el mismo visitante ya la vio en los últimos 30 min, o si es el dueño/encargado de la tienda.

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **404**: `Producto no encontrado` · `Tienda no encontrada`
- **429**: `ThrottlerException: Too Many Requests`
