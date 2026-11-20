# Configuración de mapas

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/config/maps`](#get-config-maps) | Público | Configuración de mapas para el front |

---

<a id="get-config-maps"></a>

## `GET /config/maps`

**Configuración de mapas para el front**

- **Acceso:** público (sin token).

Token PÚBLICO de Mapbox (restringido por URL) y proveedor de rutas activo (MAPBOX o LOCAL).

### Respuesta `200`

Tipo: [MapsConfigDto](esquemas.md#mapsconfigdto)

```json
{
  "provider": "LOCAL",
  "mapboxPublicToken": null,
  "styleUrl": "mapbox://styles/mapbox/streets-v12",
  "optimizationV2": false
}
```
