# Documentación — JOTA Marketplace (backend)

Documentación del backend NestJS de JOTA: cómo está construido, cómo funciona la app de punta a punta y cómo debe consumirlo el frontend.

> **Para el equipo de front, la referencia vigente es [`versionesProduccion/v4/`](../versionesProduccion/v4/README.md)** (flujos, convenciones, tiempo real, pantallas por rol, referencia de cada endpoint y OpenAPI 3.0). Lo que cambió para el front desde v3 está en [`08-cambios-desde-v3.md`](../versionesProduccion/v4/08-cambios-desde-v3.md).

| Documento | Para qué sirve |
|---|---|
| [01-arquitectura.md](./01-arquitectura.md) | Stack, módulos, infraestructura, variables de entorno, procesos en segundo plano y cómo levantar el proyecto. |
| [02-funcionamiento.md](./02-funcionamiento.md) | Cómo funciona la app: roles, ciclo de vida del vendedor, compra, pago QR, escrow, logística, disputas, reseñas, chat, ofertas, suscripciones y administración. Incluye las máquinas de estado. |
| [03-guia-frontend.md](./03-guia-frontend.md) | Guía práctica de consumo de la API: autenticación, formato de errores, tipos de datos, Socket.IO, uploads, polling y qué endpoints usa cada pantalla. |
| [04-hallazgos.md](./04-hallazgos.md) | Bugs y huecos detectados al documentar y cómo se corrigieron (qué cambió para el frontend). |
| [05-delivery-y-nuevas-funciones.md](./05-delivery-y-nuevas-funciones.md) | Pivote a delivery de plataforma: QR único, envíos locales e interciudad, repartidores, medidas de ropa, catálogo por fecha, encargados y métricas, vistas, destacados pagados. Qué cambia para el frontend y cómo migrar la base. |
| [06-integracion-front.md](./06-integracion-front.md) | Lo que se agregó para integrar el front (2026-10-05): cotización de envío, checkout por QR, tallas, nombre visible, no leídos del chat, favoritos, push, cambio de contraseña, eventos en tiempo real, cambios de forma de las respuestas, migración de la base y cuentas de staging. |
| [07-deposito-rutas-planes.md](./07-deposito-rutas-planes.md) | Depósito y rutas estándar (Mapbox o local, corte 15:00), delivery prioritario directo, QR cifrado de custodia, rastreo en vivo y avisos de llegada, verificación de identidad, registro de repartidores, planes con opciones mensual/anual/solo comisión y tarifa de servicio de 1 Bs por producto. Migración, variables de entorno y cambios para el front. |
| [08-zonas-horarios-beneficios.md](./08-zonas-horarios-beneficios.md) | Zonas de reparto con color (escritas por el admin), sin dirección escrita (zona + pin), etiqueta QR con el color de la zona, ruteo por zonas, recojo en la mañana y reparto en la tarde, horario de recepción del comprador, tiempo estimado de recorrido, beneficios de plan (reporte de ganancias, destacado cada 100 ventas, lives próximamente) y medidas de talla obligatorias. |
| [09-pedidos-front.md](./09-pedidos-front.md) | Respuesta a los pedidos del front (2026-10-15): cambio de correo/celular con código, código de 6 dígitos para recuperar la contraseña, revocación de sesiones, tickets GENERAL, chat iniciado por la tienda, enlaces para compartir y App Links, ganancias del repartidor, búsqueda de órdenes y moderación de productos (admin), y la causa del servidor de pruebas vacío. |
| [10-guia-front-pedidos-2026-10-15.md](./10-guia-front-pedidos-2026-10-15.md) | **Para el front:** qué implementar con lo nuevo del 15-10 (cambio de correo/celular, contraseña con código, sesión revocada, «Otro problema», chat desde la venta, ganancias del repartidor, buscador de órdenes y moderación del admin, compartir), con requests, respuestas, errores exactos y checklist de pruebas. |
| [11-fallos-beta-2026-10-26.md](./11-fallos-beta-2026-10-26.md) | **Fallos de la beta (informe del front del 23-10):** búsqueda `q` en 0 (índice de Meili sin clave primaria) con fallback a Postgres y Meili en `/health`, caché que no estaba en Redis (categorías viejas tras el seed), tarjeta liviana en listados con calificación de la tienda (cambia el contrato), seed coherente, despliegue, pruebas y lo que falta configurar para la beta. |
| [staging.md](./staging.md) | **Servidor de pruebas:** `.env` de staging, base y SQL, seed con cuentas de prueba, correos sin dominio verificado, webhook, datos del admin, pagos a tiendas fallidos, y lo único que queda para lanzar a producción. Plantilla de variables: [`.env.example`](../.env.example). |
| [openapi.json](./openapi.json) / [openapi.yaml](./openapi.yaml) | Especificación OpenAPI 3 exportada: **la referencia exacta de cada endpoint** (request, response, errores y códigos). |

## Swagger

Con el backend corriendo:

- **UI interactiva:** `http://localhost:4000/api/docs` (botón *Authorize* → pegar el `accessToken`; queda guardado al recargar).
- **JSON:** `http://localhost:4000/api/docs-json`
- **YAML:** `http://localhost:4000/api/docs-yaml`

Cada endpoint en Swagger documenta:

- **Acceso:** público / JWT / roles requeridos, y rate limit propio si lo tiene.
- **Request:** body (con ejemplos, tipos, enums y reglas de validación), query params y path params.
- **Respuesta exitosa:** esquema completo del JSON que devuelve (código 200 o 201).
- **Errores:** cada código posible (400, 401, 403, 404, 409, 413, 429, 500) con el **mensaje exacto** que lanza el backend, como ejemplo seleccionable.

### Regenerar `docs/openapi.json` sin levantar la app

No necesita Postgres, Redis ni la pasarela (usa el modo *preview* de Nest):

```bash
npm run docs:openapi
```

Correrlo cada vez que cambie un controller o DTO y commitear el resultado, así el equipo de front siempre tiene la versión vigente.

### Generar tipos / cliente para el frontend

```bash
# Tipos TypeScript a partir del spec
npx openapi-typescript ./docs/openapi.json -o src/api/schema.d.ts

# o un cliente completo (axios / fetch)
npx @hey-api/openapi-ts -i ./docs/openapi.json -o src/api/client
```

También se puede importar `openapi.json` en Postman o Insomnia para tener la colección completa.

## Dónde vive la documentación en el código

- `src/swagger/swagger.config.ts`: configuración del documento (título, descripción general, tags, auth).
- `src/swagger/api-endpoint.decorator.ts`: decorador `@ApiEndpoint` que usan todos los controllers para declarar resumen, acceso, rate limit y errores.
- `src/swagger/entities.ts`, `responses.ts`, `request-bodies.ts`: esquemas de respuesta y bodies documentados. **Son solo documentación**: no cambian validación ni serialización.
- `src/swagger/generate-openapi.ts`: script de exportación.

> Al agregar o modificar un endpoint, actualizar su `@ApiEndpoint` (sobre todo la lista de `errors`) y el tipo de respuesta, y regenerar el spec.
