# 05 · Delivery de plataforma y nuevas funciones

Cambios del pivote (octubre 2026): la tienda ya no gestiona envíos. Un **repartidor de la plataforma** recoge cada pedido en la tienda y lo entrega al comprador; el comprador paga **todo con un solo QR** y el escrow se libera **24 h** después de la entrega con PIN. Además: medidas de ropa, catálogo por fecha, encargados de tienda con métricas, conteo de vistas, destacados orgánicos y destacados pagados.

## 1. Qué se eliminó

| Antes | Ahora |
|---|---|
| `DeliveryType` (`LUGAR`, `TIENDA`, `DELIVERY`, `DEPARTAMENTAL`, `PAQUETERIA`) | No existe: todo es delivery de plataforma |
| `PickupStore` (sucursales) y `/stores/pickup*` | Una **dirección de recojo** por tienda en `PATCH /stores/profile` |
| Rol `PAQUETERIA`, `CourierProfile`, `CourierCoverageZone` | Rol `DELIVERY` + `DeliveryProfile` (lo crea el admin) |
| `PATCH /orders/:id/courier`, `POST /orders/:id/deliver`, `PATCH /orders/:id/delivery-status`, `GET /orders/my-deliveries`, `GET /stores/couriers`, `POST /users/upgrade-to-courier`, `/admin/couriers*` | Módulo `/delivery` y `/admin/delivery` |
| Un QR por producto | Un QR por checkout (`PaymentIntent`) |
| `Product.isFeatured` y `PATCH /products/:id/featured` | Destacados pagados + más vistos (`GET /home/featured`) |
| Ventana de 48 h | 24 h (`ESCROW_CONFIRMATION_HOURS`) |

## 2. Checkout y pago (QR único)

```
POST /orders           { productId, quantity, addressId }
POST /cart/checkout    { addressId }
```

Respuesta (ambos):

```json
{
  "paymentIntent": { "id": "…", "itemsAmount": "200", "deliveryAmount": "65", "totalAmount": "265",
                     "status": "AWAITING_PAYMENT", "qrCodeUrl": "data:image/png;base64,…", "qrExpiresAt": "…" },
  "qrData": { "qrImageBase64": "…", "expirationDate": "…" },
  "shipments": [ { "id": "…", "isIntercity": false, "deliveryFee": "15", "intercityFee": "0", … },
                 { "id": "…", "isIntercity": true,  "deliveryFee": "15", "intercityFee": "35", … } ],
  "orders": [ { "id": "…", "totalAmount": "200", "shipmentId": "…", "paymentIntentId": "…" } ]
}
```

- Un **envío por ciudad de origen**: varias tiendas de la misma ciudad comparten un envío y pagan **un** delivery.
- **Costo del envío** (lo define el admin): local = tarifa fija (`DeliveryRate`, por ciudad → departamento → general). Interciudad = tarifa fija de origen + `shippingFee` + `extraDeliveryFee` (`IntercityRate` por par de departamentos). Sin tarifa, el checkout falla.
- **Todo o nada**: si un producto no se puede comprar, no se crea nada y el error lo nombra.
- **Cancelar** (`POST /orders/:id/cancel`) cancela todo el checkout mientras no esté pagado.
- **Webhook**: `transactionId` = `paymentIntent.id`. Todas las órdenes pasan juntas a `HELD_IN_ESCROW` y se genera el PIN de cada envío.

## 3. Logística

| Paso | Quién | Endpoint | Envío |
|---|---|---|---|
| Preparar pedido | Tienda (dueño, o encargado con `canPrepareOrders`) | `PATCH /orders/:id/ready` | `AWAITING_STORE` → `READY_FOR_PICKUP` cuando todas las tiendas del envío están listas |
| Tomar del pool | Repartidor de la ciudad de origen | `GET /delivery/available`, `POST /delivery/shipments/:id/claim` | → `ASSIGNED` (reclamo atómico) |
| Recoger | Repartidor | `POST /delivery/orders/:orderId/pickup` (una vez por tienda) | → `PICKED_UP` al recoger la última |
| Salir (local) | Repartidor | `POST /delivery/shipments/:id/start` | → `IN_TRANSIT` |
| Despachar (interciudad) | Repartidor de origen | `POST /delivery/shipments/:id/dispatch { carrierName, carrierTrackingCode?, carrierReceiptUrl? }` | → `WITH_CARRIER` |
| Llegada a destino | Admin | `POST /admin/delivery/shipments/:id/arrived` | → `AT_DEST_CITY` (pool de la ciudad destino) |
| Tomar en destino | Repartidor de destino | `POST /delivery/shipments/:id/claim` | → `IN_TRANSIT` |
| Entregar | Repartidor que entrega | `POST /delivery/shipments/:id/deliver { code }` | → `DELIVERED`; las órdenes fijan `confirmationDeadline = +24 h` |
| No se pudo | Repartidor / admin | `POST …/fail { reason }` | → `FAILED_DELIVERY`; órdenes `DISPUTED` + un ticket por orden |
| Reintentar / devolver | Admin | `POST /admin/delivery/shipments/:id/retry` · `/return` | → `IN_TRANSIT` · `RETURNED_TO_STORE` |

- **PIN**: 6 dígitos, cifrado en BD. El comprador lo ve en `GET /orders/:id/delivery-code`. 5 intentos; luego se bloquea y hace falta soporte.
- **Pago a repartidores**: fuera de la app. `GET /admin/delivery/report?from=&to=` lista los envíos entregados por repartidor (recojos, entregas y montos de envío cobrados) para liquidar.
- **Auto-disputa**: si no se entrega en 14 días (local) o `estimatedDays + 7` (interciudad).

## 4. Medidas de ropa

- `Category.requiresMeasurements = true` (p. ej. "Ropa", "Calzado") obliga a que los productos de tiendas de esa categoría traigan `measurements`.
- `Subcategory.measurementFields` define las medidas obligatorias (Poleras: `largo`, `ancho_pecho`, `hombros`, `largo_manga`; Pantalones: `largo`, `cintura`, `cadera`, `tiro`, `entrepierna`, `ancho_basta`…). El formulario se arma con `GET /categories/subcategories/:id/measurement-fields`.

```json
"measurements": {
  "unit": "cm",
  "sizes": { "S": { "largo": 68, "ancho_pecho": 48, "hombros": 42, "largo_manga": 20 },
             "M": { "largo": 70, "ancho_pecho": 51, "hombros": 44, "largo_manga": 21 } },
  "notes": "Medidas tomadas con la prenda plana"
}
```

Reglas: valores en cm > 0 y ≤ 300 (se redondean a 1 decimal), máximo 20 tallas, claves fuera de la lista permitida se rechazan, máximo 8 KB.

## 5. Catálogo por fecha de publicación

- `Product.publishedAt` = primera vez que quedó `ACTIVE` (pausar y reactivar no lo cambia).
- `GET /stores/:sellerId/catalog?groupBy=day&cursor=&limit=` → más recientes primero; con `groupBy=day` devuelve `groups: [{ date: "2026-09-28", products: [...] }]` (hora de Bolivia). Scroll infinito con `nextCursor`.
- `GET /products?sort=recent|popular` (por defecto `recent`).

## 6. Encargados de tienda y respuesta automática

- El dueño crea hasta **4 encargados activos** (`POST /stores/staff`): cuenta nueva con rol `STORE_MANAGER` o una cuenta existente por correo.
- El encargado ve todas las conversaciones de su tienda (`GET /chat/sessions?role=seller`) y responde por Socket.IO. Al conectarse entra a la sala de la tienda y recibe `newChatSession` (conversación nueva) y `storeMessage` (mensaje de un comprador).
- **Respuesta automática**: al abrir una conversación nueva (`POST /chat/sessions`), si la tienda tiene `autoReplyEnabled`, se crea un mensaje `AUTO_REPLY` con precio (y oferta), stock, tallas y medidas, y el costo de envío estimado a la dirección por defecto del comprador, más el texto de `autoReplyTemplate` (`{tienda}`, `{producto}`, `{precio}`). No cuenta para métricas.
- **Métricas**: cada respuesta de la tienda se suma por encargado y por hora (`StaffResponseStat`): mensajes enviados, conversaciones atendidas (respuestas a una cola del comprador) y tiempo de respuesta. `GET /stores/staff/metrics?from=&to=&granularity=hour|day` (dueño) y `GET /stores/staff/me/metrics` (encargado) devuelven totales, mensajes por hora activa, máximo en una hora y la serie.

## 7. Vistas y destacados

- `POST /analytics/views { type: PRODUCT|STORE, id }` al abrir un producto o una tienda. 1 vista por visitante cada 30 min; no cuentan el dueño ni sus encargados. Las vistas se acumulan en Redis y se vuelcan cada 5 min a `ViewDaily` y `viewCount`.
- **Destacados pagados**: el admin fija tarifas por día (`/admin/featured/rates`, por tipo y opcionalmente por departamento, con cupos). La tienda compra días con `POST /featured/placements` (QR; pago directo a la plataforma, sin escrow). Se activa al confirmar el pago y vence sola; aviso 24 h antes.
- `GET /home/featured?type=products|stores&department=&city=`: primero los pagados vigentes (`sponsored: true`, rotación diaria), luego los más vistos de 7 días.

## 8. Base de datos y despliegue

**Mientras estés en desarrollo** no hace falta migración: sincroniza el esquema directo contra tu base de desarrollo cada vez que cambies `schema.prisma`:

```bash
npx prisma db push            # aplica el esquema (si hay cambios destructivos: --force-reset borra y recrea la base)
npx prisma generate           # Prisma 7 ya no lo corre solo
npx prisma db seed            # tampoco se corre solo
```

**Al pasar a producción** (con el esquema ya estable) se genera la migración inicial **una vez** en la máquina de desarrollo (Windows) y se versiona:

```bash
npm run db:migration:init     # escribe prisma/migrations/20261002000000_init/migration.sql (no necesita base)
npx prisma generate           # cliente Prisma al día antes de compilar
npm run build && npm test
```

En producción (base vacía):

```bash
npm run db:deploy             # prisma migrate deploy: aplica las migraciones versionadas
npx prisma db seed            # planes, Ropa/Calzado con medidas, tarifas de ejemplo, admin opcional
```

Variables nuevas en `.env`: `TRUST_PROXY=true` si hay un proxy/balanceador delante (sin esto el rate limit lo comparten todos los usuarios), `TRUST_PROXY_HOPS` (por defecto 1), `LATE_PAYMENT_RECOVERY_HOURS` (48) y `LATE_PAYMENT_CLAIM_DAYS` (7). Los montos del seed son ejemplos: ajústalos desde el panel de admin.

## 9. Pruebas

`npm test` → 42 suites en verde. Las del flujo de pagos y retención: `orders/checkout.service.spec.ts`, `orders/orders.service.spec.ts`, `orders/late-payment.service.spec.ts`, `payments/payment-intents.service.spec.ts`, `delivery/*.spec.ts`, `escrow/escrow.service.spec.ts`, `support/support.service.spec.ts`, `featured/featured.service.spec.ts`.

## 10. Zonas de reparto (La Paz – El Alto)

- Las ciudades de un área metropolitana son **una sola zona** (`src/delivery/zones.ts`): La Paz–El Alto–Viacha–Achocalla–Mecapaca–Palca; Cochabamba–Sacaba–Quillacollo–Tiquipaya–Colcapirhua–Vinto–Sipe Sipe; Santa Cruz–Warnes–La Guardia–Cotoca–El Torno–Porongo; Sucre–Yotala; Tarija–San Lorenzo. Un envío dentro de la zona es **local** (sin transporte ni recargo interciudad) y los repartidores de cualquier ciudad de la zona ven sus envíos.
- La ciudad se normaliza al guardar (direcciones, tiendas, productos, repartidores): "sta cruz" / "Santa Cruz de la Sierra" → "Santa Cruz", " el alto " → "El Alto". Una ciudad desconocida se acepta tal cual.
- `Shipment.originZone` / `destZone` guardan la zona; el pool del repartidor filtra por zona en la base.
- Si en un envío hay tiendas de varias ciudades de la misma zona, se cobra **un** delivery con la tarifa más alta de esas ciudades.

## 11. Pagos tardíos y verificación manual del QR vencido

| Caso | Qué pasa |
|---|---|
| Llega el pago (webhook) con el QR ya vencido, dentro de `LATE_PAYMENT_RECOVERY_HOURS` (48 h) y con stock | Se **recupera** la compra: órdenes `HELD_IN_ESCROW`, PIN por envío, stock descontado, oferta recontada (`LATE_PAYMENT_RECOVERED`) |
| Sin stock / producto pausado / sin cupo de destacado / fuera de plazo / monto distinto / QR **cancelado** por el comprador | Se **devuelve** el dinero (`LATE_PAYMENT_REFUNDED`, o `LATE_PAYMENT_REFUND_FAILED` para gestión manual) |
| El QR vence justo mientras llega el webhook | Se trata como pago tardío (antes el dinero quedaba cobrado sin orden) |
| El webhook nunca llega | El usuario reporta el pago de su **último** QR vencido (hasta `LATE_PAYMENT_CLAIM_DAYS`, 7 días) y un admin lo verifica a mano |

Endpoints:

```
GET  /payment-intents/me/last-expired            último QR vencido del usuario + canReport
POST /payment-intents/:id/report-payment         { reference?, receiptUrl?, note? } → ticket de soporte PAYMENT
GET  /admin/payment-intents/:id                  detalle para comparar con la pasarela (canRecover)
POST /admin/payment-intents/:id/verify           { reference, amount, note?, refundOnly? } → CONFIRMED | RECOVERED | REFUNDED | REFUND_FAILED
POST /admin/payment-intents/:id/reject-report    { reason } → cierra el reporte y avisa
```

`verify` también sirve con el QR todavía vigente si el webhook se perdió (confirma normal). Si el monto no coincide con el QR exige `refundOnly=true` (evita reembolsar por un error de tipeo). Todo es idempotente por referencia de pago. Los reportes aparecen en `GET /support/tickets?entityType=PAYMENT`.

## 12. Otros ajustes de esta ronda

- **QR cancelado ≠ vencido:** `IntentStatus.CANCELLED` cuando el comprador cancela; a un pago tardío de un QR cancelado siempre se le devuelve el dinero.
- **Ofertas:** la orden guarda `offerId`; si el QR vence o se cancela se devuelve el cupo a la oferta (y vuelve a `ACTIVE` si se había agotado por esa venta y sigue vigente).
- **PIN de entrega:** el intento se consume de forma atómica antes de comparar; peticiones en paralelo ya no saltan el límite de 5.
- **Encargados:** al eliminarlos o desactivarlos se cierran sus sockets; dejan de recibir los mensajes de la tienda al instante.
- **Cancelar un destacado pagado:** si falla el reembolso en la pasarela, el destacado vuelve a su estado (antes quedaba cancelado sin reembolso).
- **Reembolso del envío:** `PATCH /support/ticket/:id/resolve` con `REFUND_BUYER` acepta `refundDeliveryFee: true` para devolver también el delivery (una vez por envío y solo si no se entregó).
- **Proxy:** con `TRUST_PROXY=true` Express confía en un salto (`trust proxy`); el chat toma la IP que agregó el proxy (no la primera de `X-Forwarded-For`, que el cliente puede falsear).
