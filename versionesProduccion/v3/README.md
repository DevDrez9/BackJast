# JOTA Marketplace API — documentación v3

Versión 3 del backend (2026-10-05): todo lo de v2 más lo que pidió el front para integrarse — cotización de envío antes del QR, checkout por QR, tallas, nombre visible, no leídos del chat, favoritos, push, cambio de contraseña y eventos de pago/envío en tiempo real. Base: delivery de la plataforma con zonas de reparto, un solo QR por compra, escrow de 24 h tras la entrega con PIN, encargados de tienda, destacados pagados, conteo de vistas y recuperación de pagos con QR vencido.

Esta carpeta es la referencia para el equipo de frontend y para operar la API. Reemplaza a `versionesProduccion/v2/`. Lo que cambió respecto de v2 está en [07-cambios-desde-v2.md](07-cambios-desde-v2.md).

## Contenido

| Archivo | Para qué |
|---|---|
| [01-arquitectura-y-despliegue.md](01-arquitectura-y-despliegue.md) | Stack, módulos, procesos en segundo plano, variables de entorno, base de datos y pasos para desplegar |
| [02-convenciones-de-la-api.md](02-convenciones-de-la-api.md) | Autenticación, roles, ids, tipos de datos, paginación, errores, rate limits, subida de archivos |
| [03-flujos-de-la-app.md](03-flujos-de-la-app.md) | Cómo funciona la app, flujo por flujo, con las llamadas a la API en orden |
| [04-tiempo-real.md](04-tiempo-real.md) | Chat por Socket.IO: conexión, eventos y reglas |
| [05-estados-y-reglas.md](05-estados-y-reglas.md) | Máquinas de estado (pago, QR, envío), zonas, costos, plazos, límites y enums |
| [06-pantallas-por-rol.md](06-pantallas-por-rol.md) | Qué endpoints usa cada pantalla, por rol |
| [07-cambios-desde-v2.md](07-cambios-desde-v2.md) | **Qué cambió para el front** respecto de v2: endpoints nuevos, respuestas que cambiaron de forma, campos nuevos, decisiones de producto, migración de la base y cuentas de staging |
| [api/](api/README.md) | **Referencia de cada endpoint**: acceso, parámetros, body con ejemplo, respuesta con ejemplo y errores exactos |
| [api/esquemas.md](api/esquemas.md) | Todos los modelos de request y response |
| [openapi.json](openapi.json) · [openapi.yaml](openapi.yaml) | Especificación OpenAPI 3 (importable en Postman, Insomnia o generadores de clientes) |

## Resumen rápido

- **Base URL:** `http://localhost:4000` en desarrollo (sin prefijo `/api`). Swagger interactivo en `/api/docs`.
- **Auth:** `Authorization: Bearer <accessToken>`; JWT de 7 días, sin refresh token.
- **Roles:** `BUYER`, `SELLER`, `STORE_MANAGER`, `DELIVERY`, `ADMIN`.
- **Montos** llegan como string decimal y se envían como number. **Fechas** en ISO-8601 UTC.
- **Errores:** `{ statusCode, message, error }`; `message` es un array cuando falla la validación.

## Cambios respecto de v2 (resumen; detalle en [07](07-cambios-desde-v2.md))

- **Cotizar antes de pagar:** `POST /cart/quote` y `POST /orders/quote` (productos + envío, sin QR ni reserva de stock; lo que no se puede comprar va en `errors`).
- **Checkout por QR:** `GET /payment-intents/:id` devuelve pago, envíos y órdenes como el checkout (reabrir la pantalla de pago, polling, agrupar compras).
- **Tallas:** `size` en carrito y orden; obligatoria si el producto tiene `measurements.sizes`. Stock único por producto. `PATCH /cart/items/:itemId` cambia la cantidad.
- **Nombre visible (`displayName`):** opcional en el registro, editable en `PATCH /users/me`, expuesto en chat, reseñas, órdenes, ventas, repartidores y encargados.
- **Chat:** `lastMessage`, `unreadCount` y `myRole` en la bandeja; `POST /chat/sessions/:id/read`, `GET /chat/unread-count` y envío REST de respaldo `POST /chat/sessions/:id/messages`.
- **Tiempo real:** `paymentConfirmed`, `newPaidOrder`, `shipmentUpdated`, `inboxMessage`.
- **Nuevos:** favoritos (`/users/me/favorites`), dispositivos push (`/users/me/devices`), `POST /auth/change-password`, `description` de la tienda.
- **Listas paginadas** `{ data, total, page, limit }`: mis compras, mis ventas y tickets de soporte.
- Las acciones del repartidor y del admin de envíos devuelven el envío actualizado; fechas con `format: date-time` y contadores `integer` en el OpenAPI; las 158 operaciones declaran su respuesta.

## Cambios de v2 respecto de v1

- La tienda ya no gestiona envíos: un **repartidor de la plataforma** recoge en cada tienda y entrega con el **PIN** del comprador.
- **Zonas de reparto:** La Paz y El Alto (y las demás áreas metropolitanas) son una sola zona: envío local, mismo pool de repartidores.
- **Un QR por checkout** (productos + envío). El pago al vendedor se libera **24 h** después de la entrega.
- **QR vencido:** un pago que llega tarde recupera la compra (o se devuelve); si la pasarela no avisa, el comprador reporta el pago y un admin lo verifica (`/payment-intents`, `/admin/payment-intents`).
- **QR cancelado** (`CANCELLED`) separado de vencido (`EXPIRED`).
- Encargados de tienda con métricas, respuesta automática del chat, medidas de ropa, catálogo por fecha, vistas, destacados pagados.
- Reembolso opcional del costo de envío al resolver una disputa (`refundDeliveryFee`).

## Cómo regenerar esta referencia

La especificación sale del código (`src/**/*.controller.ts`, DTOs y `src/swagger/`):

```bash
npm run docs:openapi          # genera docs/openapi.json y docs/openapi.yaml
```

Copiar ambos archivos a esta carpeta. Si cambia un endpoint, actualizar también su archivo en `api/`.
