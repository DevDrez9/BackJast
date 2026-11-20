# Salud del servicio

Estado de base de datos y Redis.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/health`](#get-health) | Público | Health check (base de datos y Redis) |

---

<a id="get-health"></a>

## `GET /health`

**Health check (base de datos y Redis)**

- **Acceso:** público (sin token).

Sin rate limit. Útil para monitoreo / balanceador.

### Respuesta `200`

Tipo: object

```json
{
  "status": "ok",
  "info": {
    "database": {
      "status": "up",
      "responseTime": 12
    }
  },
  "error": {},
  "details": {
    "database": {
      "status": "up",
      "responseTime": 12
    }
  }
}
```

### Errores

- **503**: `Algún servicio caído (status: "error"; el detalle en error/details)` · `The Health Check is not successful`
