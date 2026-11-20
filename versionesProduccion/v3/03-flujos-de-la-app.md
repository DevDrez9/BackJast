# 03 · Cómo funciona la app: flujos paso a paso

JOTA es un marketplace boliviano: las tiendas publican productos, el comprador paga **todo con un solo QR bancario (productos + envío)** y la plataforma **retiene el dinero (escrow)** hasta que su **repartidor** entrega el pedido con el PIN del comprador. **24 h después** se transfiere al vendedor, descontando la comisión de su plan.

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

Antes de comprar, el comprador necesita al menos una dirección: `POST /users/me/addresses { department, city, address, phone, reference?, lat?, lng?, label?, isDefault? }`. Máximo 10; la primera queda como predeterminada. Se listan con `GET /users/me/addresses` y el `id` se usa como `addressId` en la cotización y el checkout.

### 1.3 Favoritos y notificaciones push

- **Favoritos** (cualquier rol, guardados en el servidor): `GET /users/me/favorites` (con producto, tienda y oferta), `GET /users/me/favorites/ids` (para pintar corazones), `POST /users/me/favorites { productId }`, `DELETE /users/me/favorites/:productId`. Al iniciar sesión, subir los que el teléfono tenía guardados con `POST /users/me/favorites/sync { productIds }`.
- **Push:** al iniciar sesión y cada vez que FCM renueve el token, `POST /users/me/devices { token, platform: ANDROID|IOS|WEB }`; al cerrar sesión, `DELETE /users/me/devices/:token`. Por ahora el backend solo guarda los tokens (el envío de push llega después); el badge sigue por polling.

---

## 2. Tienda (vendedor)

### 2.1 Onboarding hasta poder vender

```mermaid
flowchart TD
  A[Registro con ci<br/>o POST /users/upgrade-to-seller] --> B[Tienda creada<br/>kycStatus = UNVERIFIED]
  B --> C[PATCH /stores/profile<br/>nombre, logo, categoría, departamento, ciudad,<br/>dirección de recojo, respuesta automática]
  C --> D[POST /auth/kyc/upload<br/>foto del carnet + ci → PENDING]
  D -->|OCR falla 3 veces| E[MANUAL_REVIEW]
  D --> F{Admin<br/>PATCH /admin/kyc/:sellerId}
  E --> F
  F -->|REJECTED| D
  F -->|APPROVED| G[PATCH /stores/bank-details<br/>cuenta para cobrar]
  G --> H[Ya puede publicar productos]
```

Requisitos para que los compradores puedan comprarle:

| Requisito | Dónde se configura | Si falta |
|---|---|---|
| KYC aprobado | `POST /auth/kyc/upload` + aprobación del admin | No puede publicar |
| Cuenta bancaria | `PATCH /stores/bank-details` | No puede publicar |
| Dirección de recojo, departamento y ciudad | `PATCH /stores/profile` | El checkout falla: «La tienda X aún no configuró su dirección de recojo» |
| Ventas del mes dentro del plan | Plan de suscripción | El checkout falla: «superó su límite de ventas» |

Todo eso se ve en `GET /users/me` (`sellerProfile.kycStatus`, `hasBankAccount`, `hasPickupAddress`, `pickupAddress`/`pickupPhone`/…, `subscription`). `PATCH /stores/profile` devuelve el perfil propio completo (recojo, respuesta automática y `description` = «Sobre la tienda»).

### 2.2 Publicar productos

1. `GET /categories` → elegir subcategoría.
2. Si la categoría de la tienda es de ropa o calzado: `GET /categories/subcategories/:id/measurement-fields` → arma el formulario de medidas por talla.
3. `POST /storage/upload-multiple` (context `products`, máx. 5 imágenes) → `urls`.
4. `POST /products { title, description, price, stockAvailable, department, city, subcategoryId, imageUrls, measurements? }`.
5. Gestión: `GET /products/mine`, `PATCH /products/:id`, `PATCH /products/:id/status` (ACTIVE ↔ PAUSED), `DELETE /products/:id`.
6. Ofertas: `POST /offers` (porcentaje 1–90 % o monto fijo, con fecha de fin y/o tope de unidades), `GET /offers/mine`, `PATCH /offers/:id/cancel`. Una oferta activa por producto; se aplica sola al comprar.

`measurements` tiene la forma `{ "unit": "cm", "sizes": { "M": { "largo": 70, "ancho_pecho": 51 } }, "notes": "…" }`: valores en cm (> 0 y ≤ 300), máximo 20 tallas, solo las medidas permitidas por la subcategoría.

### 2.3 Plan de suscripción

| Campo del plan | Efecto |
|---|---|
| `salesLimitPerPeriod` | Órdenes pagadas por mes. Al superarlo, nadie puede comprarle hasta el mes siguiente |
| `activeProductsLimit` | Productos activos a la vez (`null` = sin límite) |
| `commissionPercentage` | Comisión que retiene la plataforma en cada pago al vendedor |
| `monthlyCost` | Costo del plan (se paga por QR) |

`GET /stores/subscription/plans` → `POST /stores/subscription/upgrade { tierName }` → QR. El plan cambia cuando la pasarela confirma el pago; si no se paga en 1 h, el intento expira. Todos empiezan en `PARTICULAR`.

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

- **Comprar ahora:** `POST /orders/quote { productId, quantity, size?, addressId }` (resumen) → `POST /orders { productId, quantity, size?, addressId }`.
- **Carrito:** `POST /cart/items { productId, quantity, size? }` … `GET /cart` (cambiar cantidad: `PATCH /cart/items/:itemId { quantity }`) → `POST /cart/quote { addressId }` (resumen) → `POST /cart/checkout { addressId }`.

**Cotización (`/quote`)**: mismo cálculo que el checkout, pero sin reservar stock ni generar QR, y sin cortar en el primer error. Devuelve `itemsAmount`, `deliveryAmount`, `totalAmount`, `shipments[]` (origen, destino, `isIntercity`, `deliveryFee`, `intercityFee`, `estimatedDays`, `sellerIds`), `items[]` y `errors[{ productId, size, message }]` con lo que hoy no se puede comprar (sin stock, tienda sin recojo, sin tarifa de envío, talla inválida, límite de ventas). Habilitar «Pagar» solo con `canCheckout: true`. Recotizar al cambiar dirección o carrito.

**Tallas:** `size` es obligatoria si el producto tiene tallas y prohibida si no. El mismo producto en otra talla es otro ítem del carrito y otra orden.

Qué hace el backend en el checkout (todo o nada: si un producto falla, no se crea nada y el error lo nombra):

1. Valida cada producto (activo, con stock, no es propio, la tienda tiene dirección de recojo y no superó su límite de ventas).
2. Agrupa los productos por **zona de reparto** de la tienda: **un envío (`Shipment`) por zona de origen**. Varias tiendas de la misma zona comparten un envío y pagan un solo delivery.
3. Cotiza cada envío con las tarifas del admin:
   - **Local** (tienda y comprador en la misma zona): costo fijo de delivery de la ciudad de origen. **La Paz y El Alto son la misma zona**, igual que Cochabamba–Sacaba–Quillacollo, Santa Cruz–Warnes–Cotoca, Sucre–Yotala y Tarija–San Lorenzo.
   - **Interciudad**: costo fijo de origen + transporte entre ciudades + delivery extra en destino.
4. Reserva el stock, aplica la oferta y genera **un QR de 15 min** por productos + envíos.

La respuesta trae `paymentIntent` (el QR: `id`, `totalAmount`, `qrCodeUrl`, `qrExpiresAt`…), `qrData`, `shipments[]` y `orders[]` (una por producto y talla). `order.totalAmount` es solo el producto; el envío está en `shipment.deliveryFee + intercityFee`. **Guardar `paymentIntent.id`**: con `GET /payment-intents/:id` se vuelve a obtener exactamente lo mismo (sin el QR si ya no se puede pagar), para reabrir la pantalla de pago o agrupar «Mis compras» por compra.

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
  A[Comprador paga el QR] --> B[Plataforma retiene<br/>productos + envío]
  B --> C[Repartidor entrega con PIN]
  C --> D[24 h para reclamar]
  D -->|sin reclamo o comprador confirma| E[Pago al vendedor<br/>total − comisión congelada al comprar]
  D -->|disputa| F[Admin decide:<br/>reembolso, parcial o liberar]
  B -.-> G[El costo de envío queda en la plataforma<br/>los repartidores se liquidan fuera de la app]
```

---

## 5. Preparación y entrega

```mermaid
sequenceDiagram
  participant T as Tienda / encargado
  participant API
  participant R as Repartidor
  participant C as Comprador
  T->>API: PATCH /orders/:id/ready (una vez por tienda)
  API-->>T: { order, shipmentReadyForPickup } (true cuando todas las tiendas del envío están listas)
  R->>API: GET /delivery/available (pool de su zona)
  R->>API: POST /delivery/shipments/:id/claim
  R->>API: POST /delivery/orders/:orderId/pickup (en cada tienda)
  alt local
    R->>API: POST /delivery/shipments/:id/start
  else interciudad
    R->>API: POST /delivery/shipments/:id/dispatch { carrierName, carrierTrackingCode? }
    Note over API: el admin marca la llegada: POST /admin/delivery/shipments/:id/arrived
    R->>API: (repartidor de destino) POST /delivery/shipments/:id/claim
  end
  C->>API: GET /orders/:id/delivery-code
  API-->>C: PIN de 6 dígitos
  C-->>R: dicta el PIN
  R->>API: POST /delivery/shipments/:id/deliver { code, proofPhotoUrl? }
  API-->>R: { message, shipment, confirmationDeadline: +24 h }
```

- **Pool del repartidor:** ve los envíos listos de su **zona** (un repartidor de El Alto ve los de La Paz y viceversa) y los interciudad que llegaron a su zona. La dirección exacta del comprador aparece recién al tomar el envío.
- **Toma atómica:** si dos repartidores toman el mismo envío a la vez, solo uno lo consigue.
- **Respuestas:** cada acción del repartidor (`claim`, `pickup`, `start`, `dispatch`, `fail`) devuelve el envío actualizado + `message`; en el pool `dropoff*` y `buyerName` vienen en `null`.
- **PIN:** 6 dígitos, solo lo ve el comprador. 5 intentos; después se bloquea y hace falta soporte.
- **Entrega fallida:** `POST /delivery/shipments/:id/fail { reason }` → el envío pasa a `FAILED_DELIVERY`, las órdenes a `DISPUTED` y se abre un ticket por orden. El admin decide: reintentar (`/retry`) o devolver a la tienda (`/return`).
- **Seguimiento del comprador:** `GET /orders/:id` trae `shipment.status`, el repartidor (`shipment.pickupRider` / `dropoffRider` = `{ id, displayName, phone, vehicleType, licensePlate }`) y `confirmationDeadline`. Cada cambio llega también como evento `shipmentUpdated`.
- **Después de la entrega** el comprador puede confirmar (`POST /orders/:id/confirm-receipt`, adelanta el pago al vendedor) o disputar (`POST /orders/:id/dispute { reason }`) dentro de las 24 h.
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

---

## 10. Reseñas

- Una por orden, solo cuando el pago ya se liberó al vendedor (`RELEASED_TO_SELLER`): `POST /reviews/order/:orderId { rating (1-5), comment? }`.
- El autor puede editarla (`PATCH /reviews/:id`) o borrarla (`DELETE /reviews/mine/:id`); el vendedor puede responder una vez (`POST /reviews/:id/reply`); el admin puede ocultarla (`DELETE /reviews/:id`).
- El mismo filtro de contenido del chat rechaza insultos, enlaces y teléfonos.

---

## 11. Notificaciones

Se generan en los momentos clave (orden creada, pago confirmado, cambios de entrega, disputas, KYC, reseña nueva, mensaje sin leer, pagos tardíos…). Cada una tiene `type` (`ORDER`, `PAYMENT`, `SYSTEM`, `CHAT`) y un `link` para navegar (`/orders/<id>`, `/chat/<id>`…). Se consultan por **polling**:

- Badge: `GET /notifications?limit=1` cada 30–60 s (usar `total`).
- Campana: `GET /notifications/history`.
- Al abrir: `PATCH /notifications/:id/read`; o `PATCH /notifications/read-all`.

Cada notificación se envía también por email.

---

## 12. Administración

| Área | Endpoints |
|---|---|
| Panel | `GET /support/stats` |
| Usuarios | `GET /admin/users`, `PATCH /admin/users/:userId/status`, `PATCH /admin/users/:userId/strikes/reset` |
| KYC | `GET /admin/kyc-pending`, `PATCH /admin/kyc/:sellerId` |
| Repartidores | `POST/GET /admin/delivery/riders`, `PATCH /admin/delivery/riders/:id` |
| Tarifas de envío | `GET/POST /admin/delivery/rates`, `GET/POST /admin/delivery/intercity-rates` (+ `DELETE`) |
| Envíos | `GET /admin/delivery/shipments`, `PATCH .../:id/assign`, `POST .../:id/arrived`, `.../fail`, `.../retry`, `.../return` |
| Liquidar repartidores | `GET /admin/delivery/report?from=&to=` (se les paga fuera de la app) |
| Pagos tardíos | `GET /admin/payment-intents/:id`, `POST .../verify`, `POST .../reject-report` |
| Destacados | `GET/POST /admin/featured/rates`, `GET /admin/featured/placements`, `PATCH .../:id/cancel`, `GET /admin/featured/revenue` |
| Catálogo | CRUD de `/categories` (con medidas), `POST /products/reindex`, `DELETE /reviews/:id` |
| Planes | `POST /admin/subscriptions`, `PATCH /admin/subscriptions/:id` |
| Soporte | `GET /support/tickets`, `PATCH /support/ticket/:id/resolve`, `PATCH /admin/orders/:orderId/resolve-dispute` |
| Auditoría | `GET /admin/audit-logs` |
