# 08 · Zonas con color, sin dirección escrita, mañana/tarde, horario de recepción y beneficios de plan

Cambios del 2026-10-14. Referencia exacta de cada endpoint: `docs/openapi.json` (regenerado) o Swagger en `/api/docs`.

## 1. Resumen

| Función | Qué hace |
|---|---|
| **Zonas escritas por el admin, con color** | El admin crea las zonas de cada ciudad (nombre, código corto, color `#RRGGBB`). El color no se repite entre las zonas activas de un área de reparto (p. ej. La Paz – El Alto). |
| **Sin dirección escrita** | Comprador y tienda eligen **zona + pin en el mapa + referencia corta**. Se quitó `address` de las direcciones, `pickupAddress` de la tienda, `dropoffAddress` del envío y `address` de las paradas. |
| **Colores por QR de zona** | La etiqueta del paquete trae la zona de entrega (`zone`) y `labelSvg`: etiqueta lista para imprimir con la franja del color y el código de la zona. El estante del depósito lleva el código de zona (`LPZ-SOP-1A2B3C`) y el inventario se resume por zona/color. |
| **Ruteo por zonas** | Las rutas de recojo y de entrega se arman por zona (una o más rutas por zona). Cada ruta y cada parada guarda su zona. |
| **Recojo en la mañana, reparto en la tarde** | Recojo 08:00–13:00 (corte 13:00, última ronda automática). Reparto 14:00–19:00 (al empezar la tarde se generan solas las rutas de entrega). Lo listo antes del corte se entrega esa misma tarde. |
| **Horario de recepción del comprador** | En la dirección (`receptionFrom`/`receptionTo`) o en el checkout. El estándar exige que coincida ≥ 1 h con el reparto de la tarde. Las entregas se ordenan para llegar dentro del horario. |
| **Tiempo estimado de recorrido** | Cotización: `estimatedTravelMinutes` (último tramo) y `deliveryWindow`. Rutas: `plannedStartAt`, `estimatedEndAt` y `estimatedMinutes` (manejo + paradas + esperas); cada parada con su ETA. |
| **Beneficios de suscripción** | Por plan: reporte de ganancias, 1 producto destacado gratis cada N ventas (100 en el seed) y "Acceso a lives sin verificación" (**próximamente**, solo se muestra). |
| **Especificaciones de talla obligatorias** | Las medidas por talla se exigen según la subcategoría/categoría del **producto** (no solo la tienda). Un producto que las exige y no las tiene no se puede editar sin agregarlas. |
| **Encargado de bodega** | Se mantiene el rol actual `WAREHOUSE_OPERATOR` (sin cambios). |

## 2. Migración de la base

```bash
psql "$DATABASE_URL" -f prisma/sql/2026-10-14-zonas-horarios-beneficios.sql
npx prisma generate
```

Idempotente y **sin borrar datos**: las columnas de dirección escrita quedan en la base como históricas (nullable, el back no las usa); al final del SQL hay un bloque comentado para borrarlas cuando ya no hagan falta. Además:

- Los depósitos con el corte viejo por defecto (15:00) pasan a 13:00; se agregan `deliveryWindowStart` 14:00 y `deliveryWindowEnd` 19:00.
- Si ningún plan tenía el beneficio, se activa el **reporte de ganancias** en los planes con opción paga (MONTHLY/ANNUAL). El plan solo-comisión queda sin reporte.

Después de migrar:

1. Crear las zonas de cada ciudad (`POST /admin/delivery-zones`).
2. Las tiendas eligen zona de recojo + pin (`PATCH /stores/profile { pickupZoneId, pickupLat, pickupLng }`). **Hasta hacerlo, sus productos no se pueden comprar** (`La tienda X aún no configuró su ubicación de recojo (zona y pin en el mapa)`).
3. Los compradores completan sus direcciones viejas (`needsUpdate: true`): zona + pin. Hasta hacerlo el checkout responde `Actualiza esta dirección: elige tu zona y marca tu ubicación en el mapa`.
4. Revisar beneficios de cada plan en `/admin/plans`.

Staging: `SEED_TEST_ACCOUNTS=true npx prisma db seed` crea zonas de ejemplo (La Paz: Centro, Sopocachi, Zona Sur, Miraflores; El Alto: Ciudad Satélite; Santa Cruz: Centro, Equipetrol), direcciones y tiendas con zona + pin, y los beneficios de SEGUNDA_MANO y OFICIAL.

## 3. Variables de entorno

| Variable | Para qué | Por defecto |
|---|---|---|
| `RECEPTION_MIN_OVERLAP_MINUTES` | Minutos que el horario del comprador debe coincidir con el reparto de la tarde | `60` |

Los horarios de recojo y reparto se configuran por depósito (`PATCH /admin/warehouses/:id`): `routeWindowStart`, `routeCutoff`, `deliveryWindowStart`, `deliveryWindowEnd`, `workDays`. Regla: inicio < corte ≤ inicio del reparto < fin del reparto.

## 4. Zonas

**Admin:** `GET /admin/delivery-zones?department&city&includeInactive`, `POST /admin/delivery-zones { department, city, name, code, color, sortOrder? }`, `GET|PATCH /admin/delivery-zones/:id`, `DELETE /admin/delivery-zones/:id` (desactiva).

**Público:** `GET /delivery-zones?department&city` → `[{ id, department, city, area, name, code, color, textColor }]`. `textColor` es negro o blanco, el que se lee mejor sobre `color`.

- Una zona pertenece a una ciudad; su `area` (La Paz y El Alto comparten área) decide el depósito.
- Cambiar la ciudad de una zona actualiza departamento/ciudad de las direcciones y tiendas que la usan. No se puede mover de área una zona con envíos en curso.
- Al desactivar una zona, las direcciones que la usan no pueden comprar hasta elegir otra (`La zona de tu dirección ya no está disponible: elige otra zona`).

## 5. Dirección del comprador (sin texto) y horario de recepción

`POST /users/me/addresses`:

```json
{ "label": "Casa", "zoneId": "…", "lat": -16.5103, "lng": -68.1267, "reference": "Portón negro", "phone": "70000000", "receptionFrom": "15:00", "receptionTo": "18:00" }
```

- `zoneId`, `lat`, `lng` y `phone` son obligatorios. `department` y `city` se copian de la zona (si el front los manda se ignoran; `address` ya **no** se acepta: 400 `property address should not exist`).
- Horario: ambos o ninguno (null = cualquier hora del reparto), `hasta > desde`, mínimo 60 min.
- La respuesta trae `zone` (con color) y `needsUpdate` (dirección vieja sin zona o sin pin).

**Checkout / cotización** (`POST /cart/quote`, `POST /cart/checkout`, `POST /orders/quote`, `POST /orders`) aceptan `receptionFrom`/`receptionTo` opcionales que reemplazan al horario de la dirección solo para esa compra. El envío guarda `dropoffZoneId`, el pin, la referencia y el horario.

## 6. Recojo en la mañana, reparto en la tarde

| | Recojo | Entrega |
|---|---|---|
| Ventana | `routeWindowStart`–`routeCutoff` (08:00–13:00) | `deliveryWindowStart`–`deliveryWindowEnd` (14:00–19:00) |
| Automático | En el corte (13:00): última ronda de recojo | Al empezar la tarde (14:00): rutas con todo lo que está en el depósito |
| Manual | `POST /warehouse/runs/generate { types: ['PICKUP'] }` solo en la mañana | `{ types: ['DELIVERY'] }` solo en la tarde |

- Sin `types` se generan los tipos que estén en horario; fuera de los dos horarios responde 400.
- La ruta de entrega sale a las 14:00 (o ahora, si ya empezó la tarde). Los envíos cuyo horario de recepción ya terminó quedan en `skipped.outsideReceptionWindow` y salen en el reparto del próximo día hábil.
- Cotización estándar: `estimatedDispatchDate` (día del recojo), `estimatedDeliveryDate` (mismo día en local; en interciudad, tras el viaje) y `deliveryWindow` (reparto ∩ horario del comprador). Si el horario no coincide, `deliveryOptions[0].available=false` con el motivo; el prioritario sigue disponible.

## 7. Ruteo por zonas y horario

- Las paradas se agrupan por zona (tienda: `pickupZoneId`; comprador: `dropoffZoneId`) y cada zona se planifica por separado (Mapbox o local, respetando paradas y paquetes por ruta).
- Entrega: si el recorrido más corto deja a alguien fuera de su horario, se prueba el orden por fin de horario y se queda con el que llega tarde a menos compradores. Si el repartidor llega antes del horario, el ETA de esa parada se corre al inicio del horario.
- Rutas (`/delivery/runs/*`, `/warehouse/runs`, `/admin/delivery/runs`): nuevos `zone`, `plannedStartAt`, `estimatedEndAt`, `estimatedMinutes`; cada parada trae `zone` (ya no `address`) y el envío `receptionFrom`/`receptionTo`. La tienda de una parada trae `pickupReference`, `pickupPhone`, `pickupHours` y el pin de la parada.
- `GenerationResult.zones = [{ zoneId, runs, stops }]`.

## 8. Etiqueta y depósito por color

- `GET /orders/:orderId/label` → además de `code` y `qrImageBase64`: `zone` (`name`, `code`, `color`, `textColor`), `labelSvg` (300×440, franja de color arriba y abajo, QR negro sobre blanco) y `print.zoneCode/zoneName/zoneColor`. El color va fuera del QR para no perder lectura.
- Recepción en el depósito: el estante es `CODIGO_DEPOSITO-CODIGO_ZONA-XXXXXX` y la respuesta trae `zone`.
- `GET /warehouse/inventory` → `zones: [{ zone, shipments, packages }]` y cada envío con `dropoffZone`.

## 9. Beneficios de suscripción

Campos del plan (`/admin/plans`): `hasEarningsReport`, `hasLivesWithoutVerification` (próximamente), `featuredEverySales` (null = sin el beneficio) y `featuredRewardDays` (7).

- `GET /plans`, `GET /stores/subscription/plans` y `GET /admin/plans` traen `benefits: [{ code, label, comingSoon }]`. `GET /stores/me/subscription` trae `benefits` del plan vigente y `/users/me` → `sellerProfile.plan.benefits`.
- **Reporte de ganancias:** `GET /stores/me/earnings` solo con el beneficio; si no, 403 `El reporte de ganancias es un beneficio de suscripción. Mejora tu plan para verlo.`
- **Lives:** solo se muestra (`comingSoon: true`). No hay lógica todavía.
- **1 destacado cada N ventas:** una venta cuenta cuando el pago se libera a la tienda (`PAYOUT_ACCEPTED`), una sola vez por orden, mientras el plan vigente tenga el beneficio. Al llegar a N se crea un premio y se avisa a la tienda.
  - `GET /featured/credits` → `progress { salesCounted, salesTarget, remaining, rewardDays }`, `available`, `credits[]`.
  - `POST /featured/credits/:id/redeem { productId, startsAt? }` → destacado de producto sin pago por los días del premio (ocupa cupo como uno pagado; sin cupo no se canjea).
  - Admin: `GET /admin/featured/credits?status`. Cancelar un destacado de premio (`PATCH /admin/featured/placements/:id/cancel`) no reembolsa; si todavía no había empezado, el premio vuelve a estar disponible.
  - Los destacados de premio tienen `isReward: true` y `paymentIntent: null`.

## 10. Especificaciones de talla

Las medidas por talla son obligatorias cuando la **subcategoría del producto** define medidas, cuando su **categoría** tiene `requiresMeasurements`, o cuando la tienda es de una categoría que las exige. `GET /categories/subcategories/:id/measurement-fields` → `requiresMeasurements` refleja esa regla. Mensaje: `Las especificaciones de talla son obligatorias: indica las medidas de cada talla (measurements)`.

## 11. Cambios de forma para el front

- Direcciones: sin `address`; con `zoneId`, `zone`, `receptionFrom`, `receptionTo`, `needsUpdate`. `lat`/`lng` obligatorios.
- Tienda: `pickupAddress` → `pickupZoneId` + `pickupZone`. `/users/me` → `sellerProfile.hasPickupLocation` (`hasPickupAddress` queda como alias obsoleto).
- Envíos: `dropoffAddress` → `dropoffZoneId` + `dropoffZone`; nuevos `receptionFrom`/`receptionTo`.
- Cotización: `dropoffZone`, `reception`, `shipments[].estimatedDeliveryDate`, `deliveryWindow`, `estimatedTravelMinutes`.
- Rutas y paradas: `zone`, `plannedStartAt`, `estimatedEndAt`, `estimatedMinutes`; sin `address`.
- Planes: `benefits[]` y los cuatro campos de beneficios.
- Generación de rutas: nuevos mensajes de horario; `skipped.outsideReceptionWindow`, `zones[]`.

## 12. Pendientes

- **Lives:** definir el módulo (proveedor de streaming, permisos) cuando se retome; el beneficio ya se muestra.
- Las rutas son estrictamente por zona: si una zona tiene muy pocas paradas sale una ruta corta. Si hace falta, se puede agregar "zonas vecinas" que el admin agrupe para unir rutas chicas.
- Borrar las columnas históricas de dirección cuando ya no se necesiten (bloque comentado en el SQL).
