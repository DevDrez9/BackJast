# 03 · Cómo funciona la app: flujos paso a paso

JOTA es un marketplace boliviano: las tiendas publican productos, el comprador paga **todo con un solo QR bancario (productos + envío)** y la plataforma **retiene el dinero (escrow)** hasta que su **repartidor** entrega el pedido escaneando el QR del comprador (o con su PIN). **24 h después** se transfiere al vendedor, descontando la comisión de su plan. Los pedidos **estándar** pasan por un **depósito** (recojo en rutas de la mañana, reparto en rutas de la tarde, por zona); los **prioritarios** van directo de la tienda al comprador.

Cada flujo indica las llamadas a la API en orden. El detalle de cada endpoint (qué mandar y qué recibir) está en [`api/`](api/README.md).

---

## 1. Cuenta

### 1.1 Registro e inicio de sesión

```mermaid
sequenceDiagram
  participant App
  participant API
  App->>API: POST /auth/register { email, phone, password, displayName?, ci? }
  API-->>App: { accessToken, user }
  App->>API: GET /users/me
  API-->>App: roles, buyerProfile, sellerProfile?, …
  Note over App,API: Más tarde…
  App->>API: POST /auth/login { phone, password }
  alt sin 2FA
    API-->>App: { accessToken, user }
  else con 2FA (solo vendedores)
    API-->>App: { message: "2FA required", tempToken }
    App->>API: POST /auth/2fa/verify { token } (Bearer tempToken)
    API-->>App: { accessToken, user }
  end
```

- La contraseña debe tener mayúsculas, minúsculas y al menos un número o símbolo.
- Si el registro trae `ci`, la cuenta nace con los roles `BUYER` + `SELLER` y una tienda con nombre provisional.
- **Recuperar contraseña:** `POST /auth/forgot-password { email }` envía un link `FRONTEND_URL/reset-password?token=…` (15 min) → `POST /auth/reset-password { token, password }`. Mostrar siempre «revisa tu correo», exista o no el email.
- **2FA (vendedores):** `POST /auth/2fa/generate` (QR para la app autenticadora) → `POST /auth/2fa/enable { token }`. Para quitarlo: `POST /auth/2fa/disable`.
- **Perfil:** `PATCH /users/me` (nombre visible `displayName`, foto, departamento y ciudad preferidos). **Contraseña:** `POST /auth/change-password { currentPassword, newPassword }`. **GDPR:** `POST /users/export-data`, `POST /users/delete-account`.

### 1.2 Direcciones de entrega (comprador)

No hay dirección escrita: una dirección es **zona + pin en el mapa + referencia corta**.

1. `GET /delivery-zones?department=&city=` → zonas de la ciudad, cada una con su color (`color`, `textColor`).
2. `POST /users/me/addresses { zoneId, lat, lng, phone, reference?, label?, isDefault?, receptionFrom?, receptionTo? }`.
   - `department` y `city` se copian de la zona.
   - `address` ya no se acepta.
3. Horario de recepción (opcional): `"15:00"`–`"18:00"`, ambos o ninguno, mínimo 60 min. El estándar exige que coincida al menos 1 h con el reparto de la tarde (14:00–19:00).

Máximo 10 direcciones; la primera queda como predeterminada. Se listan con `GET /users/me/addresses` y el `id` se usa como `addressId` en la cotización y el checkout. Las direcciones viejas vienen con `needsUpdate: true`: hasta completar zona y pin no se puede comprar con ellas.

### 1.3 Favoritos y notificaciones push

- **Favoritos** (cualquier rol, guardados en el servidor): `GET /users/me/favorites` (con producto, tienda y oferta), `GET /users/me/favorites/ids` (para pintar corazones), `POST /users/me/favorites { productId }`, `DELETE /users/me/favorites/:productId`. Al iniciar sesión, subir los que el teléfono tenía guardados con `POST /users/me/favorites/sync { productIds }`.
- **Push:** al iniciar sesión y cada vez que FCM renueve el token, `POST /users/me/devices { token, platform: ANDROID|IOS|WEB }`; al cerrar sesión, `DELETE /users/me/devices/:token`. El backend envía push con Firebase (FCM) cuando está configurado: cada notificación in-app sale también como push. El badge sigue por polling.

---

## 2. Tienda (vendedor)

### 2.1 Onboarding hasta poder vender

```mermaid
flowchart TD
  A[Registro con ci<br/>o POST /users/upgrade-to-seller] --> B[Tienda creada<br/>kycStatus = UNVERIFIED]
  B --> C[PATCH /stores/profile<br/>nombre, logo, categoría, zona + pin de recojo,<br/>referencia, horario, respuesta automática]
  C --> D[POST /identity/verifications purpose SELLER<br/>+ PUT documents CI_FRONT, CI_BACK, SELFIE<br/>+ POST submit]
  D --> F{Admin<br/>POST /admin/identity/verifications/:id/decision}
  F -->|REJECTED| D
  F -->|APPROVED → kycStatus APPROVED| G[PATCH /stores/bank-details<br/>cuenta para cobrar]
  G --> H[Ya puede publicar productos]
```

Requisitos para que los compradores puedan comprarle:

| Requisito | Dónde se configura | Si falta |
|---|---|---|
| Identidad aprobada (`kycStatus = APPROVED`) | `/identity/verifications` + decisión del admin. Los vendedores aprobados antes no repiten | No puede publicar |
| Cuenta bancaria | `PATCH /stores/bank-details` | No puede publicar |
| Zona y pin de recojo | `PATCH /stores/profile { pickupZoneId, pickupLat, pickupLng, pickupReference?, pickupPhone?, pickupHours? }` | El checkout falla: «La tienda X aún no configuró su ubicación de recojo (zona y pin en el mapa)» |
| Ventas del período dentro del plan | Plan de suscripción | El checkout falla: «superó su límite de ventas» |

Todo eso se ve en `GET /users/me`:

- `sellerProfile.kycStatus`, `hasBankAccount`, `hasPickupLocation`;
- `pickupZone`, `pickupReference`, `pickupPhone`, …;
- `plan` (con `benefits`) y `planTerms`.

`PATCH /stores/profile` devuelve el perfil propio completo (recojo, respuesta automática y `description` = «Sobre la tienda»). `POST /auth/kyc/upload` (solo foto del carnet + OCR) sigue funcionando, pero la app debe usar `/identity`.

### 2.2 Publicar productos

1. `GET /categories` → elegir subcategoría.
2. `GET /categories/subcategories/:id/measurement-fields` → si `requiresMeasurements` es `true`, las medidas por talla son **obligatorias**. Se exigen por la subcategoría del producto, por su categoría o por la categoría de la tienda.
3. `POST /storage/upload-multiple` (context `products`, máx. 5 imágenes) → `urls`.
4. `POST /products { title, description, price, costPrice?, stockAvailable, department, city, subcategoryId, imageUrls, measurements? }`. `costPrice` (valor de compra) es privado del dueño y sirve para ver la ganancia real.
5. Gestión: `GET /products/mine`, `PATCH /products/:id`, `PATCH /products/:id/status` (ACTIVE ↔ PAUSED), `DELETE /products/:id`.
6. Ofertas: `POST /offers` (porcentaje 1–90 % o monto fijo, con fecha de fin y/o tope de unidades), `GET /offers/mine`, `PATCH /offers/:id/cancel`. Una oferta activa por producto; se aplica sola al comprar.

`measurements` tiene la forma `{ "unit": "cm", "sizes": { "M": { "largo": 70, "ancho_pecho": 51 } }, "notes": "…" }`: valores en cm (> 0 y ≤ 300), máximo 20 tallas, solo las medidas permitidas por la subcategoría.

### 2.3 Plan de suscripción y beneficios

Un **plan** tiene límites y beneficios. Sus **opciones** fijan el precio y la comisión:

| Opción (`billingPeriod`) | Precio | Comisión |
|---|---|---|
| `NONE` | 0 (solo comisión) | la de esa opción (p. ej. 12 %) |
| `MONTHLY` | por mes | p. ej. 6 % |
| `ANNUAL` | por año | p. ej. 3 % |

| Campo del plan | Efecto |
|---|---|
| `salesLimitPerPeriod` | Órdenes pagadas por mes. Al superarlo, nadie puede comprarle hasta el mes siguiente |
| `activeProductsLimit` | Productos activos a la vez (`null` = sin límite) |
| `benefits[]` | `EARNINGS_REPORT` (reporte de ganancias), `FEATURED_EVERY_SALES` (1 destacado gratis cada N ventas), `LIVES_WITHOUT_VERIFICATION` (próximamente, solo se muestra) |

1. `GET /plans` → comparar planes, opciones y beneficios.
2. `POST /stores/me/subscription { planOptionId }` → opción paga: QR (`payment.qrData`) y evento `paymentConfirmed` con `purpose: 'SUBSCRIPTION'` al pagar. Opción NONE: cambio inmediato. Bajar de plan: queda programado al fin del período (`scheduled: true`).
3. `GET /stores/me/subscription` → `terms` (plan y comisión que rigen hoy), `benefits`, `current` y `pending`.
4. `POST /stores/me/subscription/renew` → QR de renovación. `PATCH /stores/me/subscription { autoRenew?, cancelAtPeriodEnd? }`. `DELETE /stores/me/subscription/pending` descarta un QR pendiente.

Avisos 7 días y 1 día antes de vencer. Al vencer con renovación automática pasa a `GRACE` (5 días). Sin pago, `EXPIRED`, y la tienda cae al plan de respaldo con su comisión. La comisión se congela en cada orden al comprar.

**Premios de destacado.** Con `FEATURED_EVERY_SALES`, cada venta cuenta cuando su pago se libera a la tienda.

- Progreso y premios: `GET /featured/credits`.
- Canje: `POST /featured/credits/:id/redeem { productId, startsAt? }` → destacado sin pago por los días del premio.

**Ganancias.** Con `EARNINGS_REPORT`: `GET /stores/me/earnings?from=&to=&groupBy=day|month`. Sin el beneficio responde 403 con el mensaje para mejorar el plan. El dueño puede cargar el valor de compra de cada producto (`costPrice`) para ver la ganancia real en productos, ventas y reporte; los encargados no lo ven.

### 2.4 Encargados

El dueño agrega hasta 4 encargados activos (`POST /stores/staff { email, phone?, password?, displayName?, canPrepareOrders? }`): crea la cuenta con rol `STORE_MANAGER` o vincula una existente por correo. Los encargados responden el chat de la tienda y, si tienen `canPrepareOrders`, marcan pedidos como listos. El dueño ve su desempeño en `GET /stores/staff/metrics` y cada encargado el suyo en `GET /stores/staff/me/metrics`. Al desactivar (`PATCH /stores/staff/:id { isActive: false }`) o quitar (`DELETE`) un encargado, pierde el acceso y sus conexiones de chat se cierran al instante.

---

## 3. Descubrir productos

| Qué | Llamada |
|---|---|
| Portada | `GET /home/featured?type=products\|stores&department=&city=` — primero los destacados pagados (`sponsored: true`), luego los más vistos de 7 días |
| Buscar | `GET /products?q=&department=&city=&categoryId=&subcategoryId=&sellerId=&sort=recent\|popular&page=` o `&cursor=` |
| Detalle | `GET /products/:id` + `GET /reviews/product/:productId` + `GET /offers/product/:id` |
| Tienda | `GET /stores/:sellerId` + `GET /stores/:sellerId/catalog?groupBy=day&cursor=` + `GET /reviews/seller/:sellerId` |
| Ranking | `GET /stores/top-rated?city=` (sin `city`: ranking nacional o del `department`) |
| Contar la vista | `POST /analytics/views { type: "PRODUCT" \| "STORE", id }` al abrir un producto o una tienda |

**Precio final con oferta:** si `offers[0]` existe → `PERCENTAGE`: `price × (1 − discountValue/100)`; `FIXED_AMOUNT`: `price − discountValue` (mínimo 1 Bs).

**Tallas:** si el producto tiene `measurements.sizes`, sus claves (`S`, `M`, `L`, `30`, `32`…) son las tallas que el comprador elige; mostrar las medidas de cada una. El stock es único para el producto (no hay stock por talla).

---

## 4. Compra y pago (un solo QR)

### 4.1 Checkout

Dos caminos que terminan igual:

- **Comprar ahora:** `POST /orders/quote { productId, quantity, size?, addressId, deliveryType?, receptionFrom?, receptionTo? }` (resumen) → `POST /orders { … mismos campos }`.
- **Carrito:** `POST /cart/items { productId, quantity, size? }` … `GET /cart` (cambiar cantidad: `PATCH /cart/items/:itemId { quantity }`) → `POST /cart/quote { addressId, deliveryType?, receptionFrom?, receptionTo? }` (resumen) → `POST /cart/checkout { … mismos campos }`.

**Cotización (`/quote`).** Hace el mismo cálculo que el checkout, pero sin reservar stock ni generar QR, y sin cortar en el primer error. Devuelve:

- montos: `itemsAmount`, `deliveryAmount`, `serviceFeeAmount` (+1 Bs por producto distinto), `totalAmount`;
- `deliveryOptions[]` (STANDARD y PRIORITY, cada una con `available`, `reason` y su total), `deliveryType`, `deliveryError`;
- `dropoffZone`, `reception`;
- `shipments[]`, cada uno con origen, destino, `isIntercity`, tarifas, `estimatedDispatchDate`, `estimatedDeliveryDate`, `deliveryWindow`, `estimatedTravelMinutes` y `warehouseId`;
- `items[]` (con `serviceFee`) y `errors[{ productId, size, message }]` con lo que hoy no se puede comprar.

Habilitar «Pagar» solo con `canCheckout: true`. Recotizar al cambiar la dirección, el carrito, el tipo de delivery o el horario.

**Estándar o prioritario.** Cotizar con STANDARD y armar el selector con `deliveryOptions`.

- **Estándar:** pasa por el depósito. Recojo en la mañana (corte 13:00) y entrega esa misma tarde (14:00–19:00) dentro del horario del comprador. Admite interciudad.
- **Prioritario:** un solo paquete de **una** tienda, directo al comprador, solo local, con tarifa propia.

Si una opción no está disponible (sin depósito en el área, horario que no coincide, varias tiendas, interciudad, sin tarifa), mostrar su `reason`. Al elegir PRIORITY, recotizar con `deliveryType: 'PRIORITY'` y mandar el mismo valor al checkout.

**Tallas.** `size` es obligatoria si el producto tiene tallas y prohibida si no. El mismo producto en otra talla es otro ítem del carrito y otra orden.

Qué hace el backend en el checkout. Es todo o nada: si un producto falla, no se crea nada y el error lo nombra.

1. Valida cada producto: activo, con stock, no propio, la tienda tiene zona y pin de recojo y no superó su límite de ventas. También valida la dirección (zona activa y pin).
2. Agrupa los productos por **área de reparto** de la tienda: **un envío (`Shipment`) por área de origen**. En el estándar, varias tiendas de la misma área comparten un envío y pagan un solo delivery. El prioritario admite una sola tienda.
3. Cotiza cada envío con las tarifas del admin:
   - **Local** (tienda y comprador en la misma área): costo fijo de la ciudad de origen, normal o prioritario. **La Paz y El Alto son la misma área**, igual que Cochabamba–Sacaba–Quillacollo, Santa Cruz–Warnes–Cotoca, Sucre–Yotala y Tarija–San Lorenzo.
   - **Interciudad** (solo estándar): costo fijo de origen + transporte entre ciudades + delivery extra en destino.
4. Suma la **tarifa de servicio**: 1 Bs por producto distinto (la cantidad y la talla no suman).
5. Reserva el stock, aplica la oferta, congela la comisión del plan en cada orden y genera **un QR de 15 min** por productos + envíos + tarifa.

La respuesta trae `paymentIntent` (el QR, con `id`, `totalAmount`, `serviceFeeAmount`, `qrCodeUrl`, `qrExpiresAt`…), `qrData`, `shipments[]` y `orders[]` (una por producto y talla).

- `order.totalAmount` es solo el producto. El envío está en `shipment.deliveryFee + intercityFee`.
- **Guardar `paymentIntent.id`**: `GET /payment-intents/:id` devuelve exactamente lo mismo (sin el QR si ya no se puede pagar). Sirve para reabrir la pantalla de pago o para agrupar «Mis compras» por compra.

### 4.2 Pago

```mermaid
sequenceDiagram
  participant C as Comprador (App)
  participant API
  participant P as Pasarela
  C->>API: POST /cart/checkout { addressId }
  API->>P: generar QR (15 min)
  API-->>C: paymentIntent + qrData + shipments + orders
  C->>P: paga desde la app del banco
  P->>API: POST /orders/webhook/payment (firmado)
  API->>API: intent PAID · todas las órdenes HELD_IN_ESCROW · PIN por envío
  API-->>C: evento Socket.IO paymentConfirmed (si hay socket)
  loop sin socket: cada 3-5 s
    C->>API: GET /payment-intents/:id
    API-->>C: paymentIntent.status
  end
  API-->>C: notificación «Pago exitoso»
```

Pantalla de pago:

1. Mostrar el QR (`qrData.qrImageBase64`; si no empieza con `data:`, anteponer `data:image/png;base64,`) con cuenta regresiva hasta `qrExpiresAt`.
2. Escuchar `paymentConfirmed` por Socket.IO o consultar `GET /payment-intents/:id` cada 3–5 s hasta `paymentIntent.status = PAID` → pantalla de éxito.
3. Mientras no pague puede **cancelar**: `POST /orders/:id/cancel` cancela todo el checkout (todas las órdenes de ese QR) y devuelve el stock.
4. Si el QR vence sin pago, el checkout pasa a `EXPIRED` y el stock se libera (ver §6 si el comprador dice que pagó).

### 4.3 Qué pasa con el dinero

```mermaid
flowchart LR
  A[Comprador paga el QR] --> B[Plataforma retiene<br/>productos + envío + tarifa de servicio]
  B --> C[Repartidor entrega<br/>con el QR del comprador o el PIN]
  C --> D[24 h para reclamar]
  D -->|sin reclamo o comprador confirma| E[Pago al vendedor<br/>producto − comisión congelada al comprar]
  D -->|disputa| F[Admin decide:<br/>reembolso, parcial o liberar]
  B -.-> G[Envío y tarifa de servicio quedan en la plataforma<br/>los repartidores se liquidan fuera de la app]
```

En una disputa, el tope de reembolso es lo cobrado menos la tarifa de servicio. Un QR que se pagó pero nunca se convirtió en compra (vencido o cancelado) se devuelve completo.

---

## 5. Preparación y entrega

Todas las compras empiezan igual en la tienda:

1. Llega el pedido pagado (evento `newPaidOrder`) → la tienda prepara el paquete.
2. `PATCH /orders/:id/ready` (dueño, o encargado con `canPrepareOrders`).
3. **Etiqueta:** `GET /orders/:orderId/label` → `labelSvg` para imprimir. Lleva el QR cifrado y las franjas con el color y el código de la **zona de entrega**. Se pega en el paquete. Si se pierde, `?reprint=true` (la anterior deja de valer).

Desde ahí hay dos recorridos.

### 5.1 Estándar: por el depósito, en rutas

```mermaid
sequenceDiagram
  participant T as Tienda
  participant R as Repartidor estándar
  participant D as Depósito (operador)
  participant API
  participant C as Comprador
  Note over API: mañana (08:00–13:00): rutas de RECOJO por zona
  R->>API: GET /delivery/runs/available → POST /delivery/runs/:id/accept → POST .../start
  API-->>T: «Repartidor en camino» · riderNear / riderArrived
  R->>API: POST /handoffs/scan (etiqueta) → STORE_PICKUP
  R->>D: lleva los paquetes al depósito
  D->>API: POST /handoffs/scan (etiqueta) → WAREHOUSE_RECEIVED (estante por zona)
  API-->>C: «Tu pedido está en el depósito» (envío AT_WAREHOUSE cuando llegan todos sus paquetes)
  Note over API: tarde (14:00–19:00): rutas de ENTREGA por zona, ordenadas por horario
  R->>API: acepta la ruta · POST /handoffs/scan por paquete → LOADED_FOR_DELIVERY
  R->>API: POST /delivery/runs/:id/start
  API-->>C: «Tu pedido salió a reparto» · deliveryProgress · riderNear
  C->>API: GET /orders/:orderId/delivery-qr (10 min, un uso)
  R->>API: POST /handoffs/scan (QR del comprador) → DELIVERED
  API-->>R: { shipment, confirmationDeadline: +24 h }
```

- **Rutas:** el back las genera **por zona**. Las de recojo, durante la mañana (el operador con `POST /warehouse/runs/generate`; en el corte de las 13:00, solas). Las de entrega, solas al empezar la tarde. Cada ruta trae paradas en orden con ETA, `estimatedMinutes` y la `geometry` para el mapa.
- **Interciudad:** el depósito de origen despacha al transporte (`POST /warehouse/shipments/:id/dispatch`). El de destino lo recibe escaneando (`AT_DEST_CITY`) y sale en una ruta de entrega de esa ciudad.
- **Recojo fallido** (tienda cerrada, pedido no listo): `POST /delivery/runs/:id/stops/:stopId/fail { reason }`. El pedido entra en la próxima ruta.
- **Faltantes:** el operador ve en `GET /warehouse/discrepancies` lo recogido hace más de 6 h que no llegó.

### 5.2 Prioritario: directo de la tienda al comprador

```mermaid
sequenceDiagram
  participant T as Tienda
  participant R as Repartidor prioritario
  participant API
  participant C as Comprador
  R->>API: GET /delivery/available → POST /delivery/shipments/:id/claim
  R->>API: POST /handoffs/scan (etiqueta en la tienda) → STORE_PICKUP
  R->>API: POST /delivery/shipments/:id/start
  API-->>C: riderLocationUpdated · riderNear · riderArrived
  C->>API: GET /orders/:orderId/delivery-qr
  R->>API: POST /handoffs/scan (QR del comprador) → DELIVERED
```

### 5.3 Reglas comunes

- **Pool y rutas por área:** un repartidor de El Alto ve los envíos y rutas de La Paz y viceversa. Los datos del comprador aparecen recién al tomar el envío o aceptar la ruta.
- **Tomas atómicas:** si dos repartidores toman el mismo envío o la misma ruta a la vez, solo uno lo consigue.
- **Entrega:**
  - Con el **QR del comprador**: un solo uso, vence a los 10 min y se puede pedir otro.
  - Con el **PIN** de respaldo (`GET /orders/:id/delivery-code` → `POST /delivery/shipments/:id/deliver { code }`): 6 dígitos y 5 intentos; después se bloquea y hace falta soporte.
  - Las dos vías usan el mismo cierre, así que no puede haber doble entrega.
- **Entrega fallida:** `POST /delivery/shipments/:id/fail { reason }` → `FAILED_DELIVERY`, las órdenes pasan a `DISPUTED` y se abre un ticket. El admin reintenta (`/retry`) o lo devuelve a la tienda (`/return`).
- **Seguimiento:** `GET /shipments/:id/tracking` trae estado, línea de tiempo de traspasos, repartidor (en camino), «faltan N paradas», ETA y posición en vivo cuando es su turno. En tiempo real: `trackShipment` y los eventos de [04-tiempo-real.md](04-tiempo-real.md). `GET /orders/:id` sigue trayendo `shipment.status`, `pickupRider`/`dropoffRider` y `confirmationDeadline`.
- **Después de la entrega** el comprador tiene 24 h para:
  - confirmar (`POST /orders/:id/confirm-receipt`), lo que adelanta el pago al vendedor;
  - o disputar (`POST /orders/:id/dispute { reason }`).
- **Auto-disputa:** si un pedido pagado no se entrega en 14 días (local) o en los días estimados + 7 (interciudad), pasa solo a disputa con un ticket.

---

## 6. QR vencido: pago tardío y verificación manual

A veces el comprador paga justo cuando el QR vence, o la pasarela avisa tarde.

| Caso | Qué hace el backend |
|---|---|
| El aviso de pago llega con el QR vencido hace **menos de 48 h** y los productos siguen disponibles | **Recupera la compra**: órdenes `HELD_IN_ESCROW`, PIN, stock descontado. El comprador recibe «Pago exitoso» |
| Sin stock, producto pausado, monto distinto, más de 48 h, o QR **cancelado** por el comprador | **Devuelve el dinero** automáticamente y avisa al comprador |
| El aviso de la pasarela nunca llega | El comprador **reporta** el pago y un admin lo **verifica a mano** |

```mermaid
sequenceDiagram
  participant C as Comprador
  participant API
  participant A as Admin
  C->>API: GET /payment-intents/me/last-expired
  API-->>C: { intent, canReport, reason }
  C->>API: POST /payment-intents/:id/report-payment { reference?, receiptUrl?, note? }
  API-->>C: { ticketId, status: "OPEN" }
  API-->>A: notificación «Pago por verificar»
  A->>API: GET /admin/payment-intents/:id (compara con la pasarela)
  alt el pago está en la pasarela
    A->>API: POST /admin/payment-intents/:id/verify { reference, amount }
    API-->>A: result = RECOVERED | REFUNDED | CONFIRMED
  else no está
    A->>API: POST /admin/payment-intents/:id/reject-report { reason }
  end
  API-->>C: notificación con el resultado
```

- Solo se puede reportar el **último** QR vencido del usuario, hasta **7 días** después de vencer.
- `verify` también sirve si el QR sigue vigente y el aviso se perdió (`CONFIRMED`).
- Si el monto escrito por el admin no coincide con el del QR, el sistema no devuelve dinero a menos que se mande `refundOnly: true`, para evitar reembolsos por un error de tipeo.
- Los reportes aparecen en `GET /support/tickets?entityType=PAYMENT`.
- Lo mismo aplica a los QR de destacados: el dueño de la tienda es quien reporta.

---

## 7. Disputas y soporte

- **Abrir:** `POST /orders/:id/dispute { reason }` (o `POST /support` con `entityType: "ORDER"`) mientras el pago está retenido. La orden pasa a `DISPUTED` y los fondos quedan congelados.
- **Reportar una reseña:** `POST /support { entityType: "REVIEW", relatedEntityId, reason }` (comprador o vendedor involucrado).
- **Mis tickets:** `GET /support/my-tickets` (paginado). Cada ticket resuelto trae `resolutionAction`, `resolutionNote`, `refundedAmount` y `resolvedAt`.
- **Resolver (admin):** `PATCH /support/ticket/:id/resolve { resolutionAction, amountToRefund?, refundDeliveryFee?, resolutionNote? }` o `PATCH /admin/orders/:orderId/resolve-dispute { action }`:

| Acción | Efecto |
|---|---|
| `REFUND_BUYER` | Devuelve el producto al comprador, orden `REFUNDED`, stock repuesto. Con `refundDeliveryFee: true` también devuelve el envío (una vez por envío y solo si no se entregó) |
| `PARTIAL_REFUND` | Devuelve `amountToRefund` y paga el resto al vendedor |
| `RELEASE_TO_SELLER` | Paga al vendedor |
| `REMOVE_REVIEW` | Oculta la reseña |
| `DISMISS` / sin acción | Solo cierra el ticket |

Los reembolsos se hacen contra el QR del checkout: la suma devuelta nunca supera lo cobrado.

---

## 8. Chat

1. El comprador abre la conversación desde un producto: `POST /chat/sessions { productId }`. Si es nueva (`isNew: true`) y la tienda tiene respuesta automática, llega un mensaje `AUTO_REPLY` con precio, oferta, stock, tallas, medidas y costo de envío estimado a su dirección predeterminada.
2. La tienda (dueño y encargados conectados) recibe el evento `newChatSession`.
3. Los mensajes van por Socket.IO (`joinChat`, `sendMessage` → `newMessage`); la tienda recibe además `storeMessage` por cada mensaje de un comprador. Detalle en [04-tiempo-real.md](04-tiempo-real.md).
4. Historial: `GET /chat/sessions/:sessionId/messages`. Bandeja: `GET /chat/sessions?role=buyer|seller&stage=` (cada conversación con `lastMessage`, `unreadCount`, `myRole` y `buyer.user.displayName`) y `GET /chat/sessions/counts`. Badge: `GET /chat/unread-count`. Al abrir una conversación: `POST /chat/sessions/:id/read`.
   Si el socket está caído, enviar con `POST /chat/sessions/:id/messages { content }`.
5. **Filtro de seguridad:** enlaces, insultos o números de 8+ dígitos se ocultan (`[MENSAJE OCULTO: …]`) y suman un strike al remitente. **Con 3 strikes la cuenta se banea.**
6. **Etapas:** `CONSULTA_NUEVA` → `POR_CONCRETAR` (al 5º mensaje) → `VENTA_CONCLUIDA` (al pagarse una orden de ese producto).
7. Si el destinatario no está conectado, recibe una notificación (y un email).

---

## 9. Destacados pagados

1. `GET /featured/rates` y `GET /featured/availability?target=PRODUCT|STORE&days=7` → precio y cupos.
2. `POST /featured/placements { target, productId?, days, startsAt? }` → QR (va directo a la plataforma, sin escrow).
3. Al confirmarse el pago (evento `paymentConfirmed`), el destacado queda `SCHEDULED` o `ACTIVE`; vence solo y avisa 24 h antes. Se ve en `GET /featured/placements/mine` (con `department`, `refundedAmount` y el QR mientras está pendiente).
4. En la portada aparecen primero los destacados vigentes (con rotación diaria si hay más que el límite).
5. El admin fija las tarifas por día (`/admin/featured/rates`, por tipo y departamento, con cupos) y puede cancelar con reembolso prorrateado de los días no usados.
6. **Destacados de premio** (beneficio `FEATURED_EVERY_SALES`): `GET /featured/credits` → `POST /featured/credits/:id/redeem { productId, startsAt? }`. Sin QR ni pago (`isReward: true`); ocupan cupo como uno pagado. Cancelarlos no reembolsa.

---

## 10. Reseñas

- Una por orden, solo cuando el pago ya se liberó al vendedor (`RELEASED_TO_SELLER`): `POST /reviews/order/:orderId { rating (1-5), comment? }`.
- El autor puede editarla (`PATCH /reviews/:id`) o borrarla (`DELETE /reviews/mine/:id`); el vendedor puede responder una vez (`POST /reviews/:id/reply`); el admin puede ocultarla (`DELETE /reviews/:id`).
- El mismo filtro de contenido del chat rechaza insultos, enlaces y teléfonos.

---

## 11. Notificaciones

Se generan en los momentos clave (orden creada, pago confirmado, cambios de entrega, disputas, KYC, reseña nueva, mensaje sin leer, pagos tardíos…). Cada una tiene `type` (`ORDER`, `PAYMENT`, `SYSTEM`, `CHAT`, `DELIVERY`) y un `link` para navegar (`/orders/<id>`, `/chat/<id>`…). `DELIVERY` agrupa los avisos de la logística: repartidor en camino, en el depósito, salió a reparto, cerca, llegó. Se consultan por **polling**:

- Badge: `GET /notifications?limit=1` cada 30–60 s (usar `total`).
- Campana: `GET /notifications/history`.
- Al abrir: `PATCH /notifications/:id/read`; o `PATCH /notifications/read-all`.

Cada notificación se envía también por email y, si el usuario registró dispositivos y FCM está configurado, por push.

---

## 12. Administración

| Área | Endpoints |
|---|---|
| Panel | `GET /support/stats` |
| Usuarios | `GET /admin/users`, `PATCH /admin/users/:userId/status`, `PATCH /admin/users/:userId/strikes/reset` |
| Identidad | `GET /admin/identity/verifications`, `GET .../:id`, `POST .../:id/decision` · (viejo) `GET /admin/kyc-pending`, `PATCH /admin/kyc/:sellerId` |
| Repartidores | `POST/GET /admin/delivery/riders`, `PATCH /admin/delivery/riders/:id` (con `riderType`) · solicitudes: `GET /admin/delivery/applications`, `POST .../:id/approve`, `PATCH .../:id/reject` |
| Zonas | `GET/POST /admin/delivery-zones`, `GET/PATCH/DELETE /admin/delivery-zones/:id` |
| Depósitos | `GET/POST /admin/warehouses`, `GET/PATCH /admin/warehouses/:id`, `POST /admin/warehouses/:id/staff`, `DELETE .../staff/:staffId` |
| Rutas y mapa | `GET /admin/delivery/runs`, `GET .../:id`, `PATCH .../:id/rider`, `POST .../:id/cancel`, `GET /admin/delivery/map` |
| Tarifas de envío | `GET/POST /admin/delivery/rates` (con `priorityFee`), `GET/POST /admin/delivery/intercity-rates` (+ `DELETE`) |
| Envíos | `GET /admin/delivery/shipments`, `PATCH .../:id/assign`, `POST .../:id/arrived`, `.../fail`, `.../retry`, `.../return` |
| Liquidar repartidores | `GET /admin/delivery/report?from=&to=` (se les paga fuera de la app) |
| Pagos tardíos | `GET /admin/payment-intents/:id`, `POST .../verify`, `POST .../reject-report` |
| Destacados | `GET/POST /admin/featured/rates`, `GET /admin/featured/placements`, `PATCH .../:id/cancel`, `GET /admin/featured/revenue`, `GET /admin/featured/credits` |
| Planes | `GET/POST /admin/plans`, `GET/PATCH/DELETE /admin/plans/:id`, `POST /admin/plans/:id/options`, `DELETE .../options/:optionId`, `GET /admin/plans/subscriptions`, `GET /admin/plans/revenue`, `POST /admin/plans/sellers/:sellerId/assign` |
| Catálogo | CRUD de `/categories` (con medidas y `requiresMeasurements`), `POST /products/reindex`, `DELETE /reviews/:id` |
| Soporte | `GET /support/tickets`, `PATCH /support/ticket/:id/resolve`, `PATCH /admin/orders/:orderId/resolve-dispute` |
| Auditoría | `GET /admin/audit-logs` |
