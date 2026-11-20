# JOTA Marketplace API — documentación v4

Versión 4 del backend (14 de octubre de 2026). Incluye todo lo de v3 más tres tandas de cambios:

- **6 de octubre:** delivery prioritario, valor de compra y ganancia real.
- **13 de octubre:** depósito y rutas, custodia con QR, rastreo en vivo, verificación de identidad, registro de repartidores, planes nuevos y tarifa de servicio.
- **14 de octubre:** zonas de reparto con color, direcciones sin texto (zona + pin), recojo en la mañana y reparto en la tarde, horario de recepción, tiempo estimado de recorrido, beneficios de plan y medidas de talla obligatorias.

Esta carpeta es la referencia para el equipo de frontend y reemplaza a `versionesProduccion/v3/`. **Para adaptar el front, empezar por [08-cambios-desde-v3.md](08-cambios-desde-v3.md) (qué cambió y por qué) y seguir con [09-funciones-front.md](09-funciones-front.md) (qué funciones agregar, modificar o quitar).**

## Contenido

| Archivo | Para qué |
|---|---|
| [08-cambios-desde-v3.md](08-cambios-desde-v3.md) | **Qué cambió para el front:** lo que rompe pantallas existentes, funciones nuevas por rol, eventos en tiempo real, estados nuevos, cuentas de staging y pendientes |
| [09-funciones-front.md](09-funciones-front.md) | **Lista de trabajo del front:** funciones del cliente por agregar (71), modificar (53) y quitar (3) según el diff del OpenAPI v3 → v4, con firmas, handlers de socket, componentes nuevos y checklist por pantalla. Incluye el anexo v2 → v3 |
| [01-arquitectura-y-despliegue.md](01-arquitectura-y-despliegue.md) | Stack, módulos, procesos en segundo plano, variables de entorno, base de datos y despliegue |
| [02-convenciones-de-la-api.md](02-convenciones-de-la-api.md) | Autenticación, roles, ids, tipos de datos, paginación, errores, rate limits, subida de archivos |
| [03-flujos-de-la-app.md](03-flujos-de-la-app.md) | Cómo funciona la app, flujo por flujo, con las llamadas en orden |
| [04-tiempo-real.md](04-tiempo-real.md) | Socket.IO: chat, avisos de pago y envío, rastreo del repartidor |
| [05-estados-y-reglas.md](05-estados-y-reglas.md) | Máquinas de estado, zonas, costos, horarios, plazos, límites y enums |
| [06-pantallas-por-rol.md](06-pantallas-por-rol.md) | Qué endpoints usa cada pantalla, por rol |
| [07-cambios-desde-v2.md](07-cambios-desde-v2.md) | Histórico: cambios de v2 a v3 |
| [api/](api/README.md) | **Referencia de cada endpoint** (226): acceso, parámetros, body con ejemplo, respuesta con ejemplo y errores exactos |
| [api/esquemas.md](api/esquemas.md) | Todos los modelos de request y response |
| [openapi.json](openapi.json) · [openapi.yaml](openapi.yaml) | Especificación OpenAPI 3 (Postman, Insomnia o generadores de clientes) |

## Resumen rápido

- **Base URL:** `http://localhost:4000` en desarrollo, sin prefijo `/api`. Swagger interactivo en `/api/docs`.
- **Auth:** `Authorization: Bearer <accessToken>`. El JWT dura 7 días y no hay refresh token.
- **Roles:** `BUYER`, `SELLER`, `STORE_MANAGER`, `DELIVERY`, `WAREHOUSE_OPERATOR` (nuevo), `ADMIN`.
- **Datos:** los montos llegan como string decimal y se envían como number; las fechas van en ISO-8601 UTC.
- **Errores:** `{ statusCode, message, error }`; `message` es un array cuando falla la validación.

## Cambios respecto de v3 (resumen; detalle en [08](08-cambios-desde-v3.md))

**Lo que rompe pantallas existentes**

- Direcciones sin texto: `zoneId` + pin (`lat`/`lng` obligatorios) + referencia; `address` ya no se acepta. Las direcciones viejas llegan con `needsUpdate: true`.
- Tienda: `pickupAddress` → `pickupZoneId` + pin; `hasPickupLocation`.
- Planes: `options[]` (NONE / MONTHLY / ANNUAL) y `benefits[]`. Se retiraron `POST /stores/subscription/upgrade` y `/admin/subscriptions`.
- Checkout: tarifa de servicio de +1 Bs por producto, `deliveryType` (STANDARD / PRIORITY), horario de recepción y fechas estimadas de entrega.
- Estado nuevo `AT_WAREHOUSE`; notificaciones con `type: 'DELIVERY'`.

**Funciones nuevas**

- **Comprador:** selector de delivery, horario de recepción, rastreo en vivo, QR de entrega de un solo uso.
- **Tienda:** etiqueta QR con el color de la zona, verificación de identidad, suscripción por QR, premios de destacado, reporte de ganancias como beneficio, costo y ganancia por producto.
- **Repartidor:** dos tipos (prioritario por pool; estándar por rutas), escaneo de QR, ubicación por socket, registro con solicitud.
- **Operador de depósito** (rol nuevo): recepción por escaneo, estantes por zona, inventario, faltantes, despacho interciudad, generación de rutas.
- **Admin:** zonas con color, depósitos, rutas, mapa en vivo, identidad, solicitudes de repartidor, planes y suscripciones, premios.

## Cómo regenerar esta referencia

La especificación sale del código (`src/**/*.controller.ts`, DTOs y `src/swagger/`, con las respuestas de v4 en `src/swagger/responses-v4.ts`):

```bash
npm run docs:openapi                                               # genera docs/openapi.json y docs/openapi.yaml
cp docs/openapi.json docs/openapi.yaml versionesProduccion/v4/
python3 versionesProduccion/v4/herramientas/gen.py versionesProduccion/v4/openapi.json versionesProduccion/v4
```

Si cambia un endpoint, actualizar también su `@ApiOkResponse` / `@ApiCreatedResponse` y regenerar.
