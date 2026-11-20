# 02 · Funcionamiento de la app

JOTA es un marketplace boliviano estilo Mercado Libre + Mercado Pago: las tiendas publican productos, los compradores pagan con **un solo QR bancario (productos + envío)** y la plataforma **retiene el dinero (escrow)** hasta que su **repartidor** entrega el pedido. 24 h después se transfiere al vendedor, descontando la comisión de su plan.

> Detalle completo del modelo de delivery, encargados, vistas y destacados: [05-delivery-y-nuevas-funciones.md](./05-delivery-y-nuevas-funciones.md).

## 1. Actores y roles

| Rol | Quién | Cómo se obtiene | Puede |
|---|---|---|---|
| `BUYER` | Comprador | Todo registro | Carrito, comprar, pagar, confirmar recepción, disputar, reseñar, chatear |
| `SELLER` | Dueño de tienda | Registro con `ci`, o `POST /users/upgrade-to-seller` | Publicar productos y ofertas, preparar pedidos, gestionar encargados, comprar destacados, responder reseñas |
| `STORE_MANAGER` | Encargado de tienda | Lo crea el dueño (`POST /stores/staff`, máx. 4 activos) | Responder el chat de la tienda; preparar pedidos si tiene `canPrepareOrders`. Sus respuestas se miden por hora |
| `DELIVERY` | Repartidor de la plataforma | Lo crea el ADMIN (`POST /admin/delivery/riders`) | Tomar envíos del pool de su ciudad, recoger en tiendas, despachar interciudad y entregar con el PIN del comprador. Se le paga fuera de la app |
| `ADMIN` | Operador | Asignado en BD (o seed) | Backoffice: KYC, repartidores, tarifas de delivery y destacados, envíos, usuarios, planes, disputas, moderación |
| `SUPPORT` | — | Existe en el enum | Sin permisos propios hoy |

Un usuario puede tener varios roles a la vez (todo vendedor es también comprador).

**Identificadores:** cada rol tiene su perfil con su propio id. `User.id` (userId) ≠ `BuyerProfile.id` (buyerId) ≠ `SellerProfile.id` (sellerId) ≠ `DeliveryProfile.id` (repartidor) ≠ `StoreStaff.id` (encargado). Los endpoints indican cuál esperan.

## 2. Cuenta y seguridad

- **Registro** (`POST /auth/register`): email, celular (+591…), contraseña fuerte y opcionalmente `ci`. Devuelve directamente `accessToken` + `user`.
- **Login** (`POST /auth/login`): por **celular** y contraseña. 5 intentos fallidos bloquean la cuenta 15 min. Límite de 5 intentos por minuto.
- **2FA (solo vendedores)**: `generate` → escanear QR → `enable`. Desde entonces el login devuelve un `tempToken` (5 min) que se canjea en `POST /auth/2fa/verify` con el código.
- **Sesión**: JWT de 7 días, sin refresh. En cada request se verifica que la cuenta siga `ACTIVE` (con caché de 60 s), así que un baneo corta el acceso enseguida (401).
- **Recuperar contraseña**: `forgot-password` envía un link `FRONTEND_URL/reset-password?token=…` (15 min) → `reset-password`.
- **GDPR**: exportar datos y eliminar cuenta (soft delete).

## 3. Ciclo de vida del vendedor

```mermaid
flowchart LR
  A[Registro con ci<br/>o upgrade-to-seller] --> B[Tienda creada<br/>KYC UNVERIFIED]
  B --> P[PATCH /stores/profile<br/>nombre, logo, ciudad]
  P --> C[POST /auth/kyc/upload<br/>KYC PENDING + OCR]
  C -->|OCR falla 3 veces| D[MANUAL_REVIEW]
  C --> E{ADMIN revisa<br/>PATCH /admin/kyc/:sellerId}
  D --> E
  E -->|APPROVED| F[PATCH /stores/bank-details]
  E -->|REJECTED| C
  F --> G[Puede publicar productos]
```

La tienda nace con un nombre provisional (`Tienda-xxxxxxxx`); el vendedor la personaliza con `PATCH /stores/profile` (nombre único, logo, banner, categoría, departamento y ciudad). La ciudad es la que usa el ranking de tiendas.

Requisitos para publicar (`POST /products`): `kycStatus = APPROVED` **y** cuenta bancaria configurada. Además, el plan limita los productos activos y las ventas por mes. El estado de todo esto se lee en `GET /users/me` (`sellerProfile.kycStatus`, `hasBankAccount`, `subscription`).

### Planes de suscripción

| Campo | Efecto |
|---|---|
| `salesLimitPerPeriod` | Órdenes pagadas por mes calendario. Al superarlo, nadie puede comprarle hasta el mes siguiente. |
| `activeProductsLimit` | Productos ACTIVE simultáneos (`null` = ilimitado). |
| `commissionPercentage` | % que retiene la plataforma en cada payout. |
| `monthlyCost` | Lo que cuesta subir a ese plan (se cobra por QR). |

Todo vendedor empieza en `PARTICULAR` (10 ventas/mes, 5 % de comisión, gratis). Los planes y precios se listan en `GET /stores/subscription/plans`. Para cambiar: `POST /stores/subscription/upgrade` genera un QR; el plan cambia cuando la pasarela confirma el pago por webhook. Si no paga en 1 h, el intento expira.

## 4. Catálogo

- **Categorías → Subcategorías → Productos.** Las administra ADMIN; el árbol es público (`GET /categories`).
- **Productos**: título, descripción, precio (Bs), stock, hasta 5 imágenes, ubicación (departamento + ciudad), subcategoría. Estados: `ACTIVE` (visible), `PAUSED` (oculto por el vendedor, reversible con `PATCH /products/:id/status`), `BANNED`. `DELETE /products/:id` es una baja definitiva (soft delete: cancela ofertas, lo quita de carritos y borra imágenes). El vendedor ve todos los suyos en `GET /products/mine`.
- **Búsqueda** (`GET /products`): texto, departamento, ciudad, categoría, subcategoría o tienda (`sellerId`); destacados primero; paginación por página o por cursor. Con MeiliSearch activo, la búsqueda de texto es por relevancia.
- **Ofertas**: el vendedor crea una oferta (porcentaje 1–90 % o monto fijo) con fecha de fin y/o tope de unidades. Hay una sola oferta activa por producto, se aplica sola al comprar y los listados la traen en `offers[0]`.
  Precio final = `price × (1 − %/100)` o `price − monto`, mínimo 1 Bs.
- **Destacados**: ADMIN marca `isFeatured`.
- **Tiendas**: perfil público en `GET /stores/:sellerId` (logo, banner, ciudad, verificada, rating, productos activos). Ranking por ciudad en `GET /stores/top-rated?city=`: tiendas con KYC aprobado y ≥ 3 reseñas, por promedio.

## 5. Compra y pago (motor transaccional)

Dos caminos que terminan igual — **un solo QR por checkout con productos + envío**:

- **Comprar ahora**: `POST /orders { productId, quantity, addressId }`.
- **Carrito**: `POST /cart/items` … → `POST /cart/checkout { addressId }` (todo o nada).

`addressId` es una dirección guardada del comprador (`/users/me/addresses`). Al hacer checkout:

1. Se valida cada producto (activo, stock, no propio, tienda con dirección de recojo, límite de ventas del plan).
2. Los ítems se agrupan por **ciudad de la tienda**: un `Shipment` (envío) por ciudad de origen.
3. Se cotiza cada envío con las tarifas del admin: **costo fijo de delivery**; si la tienda está en otra ciudad se suma el **recargo interciudad** (envío + delivery extra en destino). Sin tarifa → error.
4. Se reserva el stock, se aplica la oferta y se genera **un QR (15 min)** por `productos + envíos`. Se crean `PaymentIntent` + `Shipment`s + una `OrderTicket` por producto (`AWAITING_QR`, `AWAITING_STORE`). Si algo falla, el stock vuelve.

`OrderTicket.totalAmount` es solo el producto; el envío vive en `Shipment.deliveryFee + intercityFee`.

### Estados de pago (`paymentStatus`) — el escrow

```mermaid
stateDiagram-v2
  [*] --> AWAITING_QR: checkout (QR único, 15 min)
  AWAITING_QR --> HELD_IN_ESCROW: webhook pago OK (todas las órdenes del QR a la vez)
  AWAITING_QR --> REFUNDED: QR vencido o comprador cancela — stock devuelto (todo el checkout)
  HELD_IN_ESCROW --> PROCESSING_PAYOUT: 24 h tras la entrega con PIN, o comprador confirma
  HELD_IN_ESCROW --> DISPUTED: comprador disputa / entrega fallida / sin entrega en plazo
  PROCESSING_PAYOUT --> RELEASED_TO_SELLER: webhook PAYOUT_ACCEPTED
  PROCESSING_PAYOUT --> HELD_IN_ESCROW: payout rechazado o 5 fallos
  DISPUTED --> REFUNDED: ADMIN REFUND_BUYER (reembolso contra el PaymentIntent)
  DISPUTED --> PROCESSING_PAYOUT: ADMIN RELEASE_TO_SELLER / PARTIAL_REFUND
  RELEASED_TO_SELLER --> [*]
  REFUNDED --> [*]
```

- El webhook (`transactionId` = id del `PaymentIntent`) pasa el intent a `PAID`, **todas** sus órdenes a `HELD_IN_ESCROW` (o ninguna), descuenta stock, genera el **PIN de entrega** de cada envío y registra `PAYMENT_RECEIVED` + `DELIVERY_FEE_COLLECTED`.
- Pago tardío sobre un QR vencido o cancelado → reembolso automático del total (`LATE_PAYMENT_REFUNDED`).
- Reembolsos de disputas: contra el `PaymentIntent`, solo el monto de esa orden; la suma nunca supera lo cobrado (`refundedAmount`).
- Payout al vendedor = `order.totalAmount − comisión`. El envío queda en la plataforma; los repartidores se liquidan fuera de la app (`GET /admin/delivery/report`).
- Plazos: 24 h tras la entrega para reclamar; auto-disputa si no se entrega en 14 días (local) o `días estimados + 7` (interciudad).

## 6. Logística (delivery de la plataforma)

Ya no hay paquetería, recojo en sucursal ni envíos gestionados por la tienda: **todo pedido lo recoge un repartidor de la plataforma y lo entrega al comprador**.

```mermaid
stateDiagram-v2
  [*] --> AWAITING_STORE: pagado
  AWAITING_STORE --> READY_FOR_PICKUP: todas las tiendas del envío marcaron "listo"
  READY_FOR_PICKUP --> ASSIGNED: repartidor lo toma del pool (o admin asigna)
  ASSIGNED --> PICKED_UP: recogido en todas las tiendas
  PICKED_UP --> IN_TRANSIT: local
  PICKED_UP --> WITH_CARRIER: interciudad (bus / encomienda)
  WITH_CARRIER --> AT_DEST_CITY: admin marca llegada
  AT_DEST_CITY --> IN_TRANSIT: repartidor de destino lo toma
  IN_TRANSIT --> DELIVERED: PIN del comprador (inicia 24 h)
  IN_TRANSIT --> FAILED_DELIVERY: no se pudo entregar (disputa + ticket)
  FAILED_DELIVERY --> IN_TRANSIT: admin reintenta
  FAILED_DELIVERY --> RETURNED_TO_STORE: admin devuelve
```

- Tienda (dueño o encargado con permiso): `PATCH /orders/:id/ready`.
- Repartidor: `GET /delivery/available`, `POST /delivery/shipments/:id/claim`, `POST /delivery/orders/:orderId/pickup`, `POST /delivery/shipments/:id/start` (local) o `/dispatch` (interciudad), `POST /delivery/shipments/:id/deliver { code }`, `/fail`.
- Comprador: ve el PIN en `GET /orders/:id/delivery-code` y se lo dicta al repartidor (5 intentos).
- Admin: `/admin/delivery/*` (repartidores, tarifas, asignar, llegada interciudad, reintento, devolución, reporte).

## 7. Disputas y soporte

- El comprador puede **disputar** mientras el pago está retenido: `POST /orders/:id/dispute { reason }` (o `POST /support` con `entityType: ORDER`). La orden pasa a `DISPUTED` y los fondos quedan congelados.
- Si una orden pagada pasa 14 días sin entregarse, el sistema la disputa automáticamente (orden `DISPUTED` + ticket a nombre del comprador, en una sola transacción) y notifica a ambas partes.
- El usuario ve sus tickets en `GET /support/my-tickets`.
- También se pueden **reportar reseñas** (`entityType: REVIEW`), por el comprador o el vendedor involucrado.
- ADMIN ve los tickets (`GET /support/tickets`, con filtros por estado/tipo y paginación) y resuelve (`PATCH /support/ticket/:id/resolve` o `PATCH /admin/orders/:orderId/resolve-dispute`):
  - `REFUND_BUYER`: reembolso total por la pasarela, orden `REFUNDED`, stock repuesto.
  - `PARTIAL_REFUND`: devuelve `amountToRefund` y libera el resto al vendedor.
  - `RELEASE_TO_SELLER`: libera el pago.
  - `REMOVE_REVIEW`: oculta la reseña.
  - `DISMISS` / sin acción: solo cierra el ticket.

## 8. Reseñas

- Una por orden, solo después de `RELEASED_TO_SELLER`. Rating 1–5 + comentario opcional (≤ 1000).
- Filtro de contenido: se rechazan insultos, enlaces y números de 8+ dígitos (evita que se pasen teléfonos).
- El autor puede editar o borrar la suya; el vendedor puede responder una vez; ADMIN puede ocultar.
- Promedios públicos por producto (`/reviews/product/:id`) y por tienda (`/reviews/seller/:sellerId`).

## 9. Chat en tiempo real

- Una conversación por (comprador, vendedor, producto). La abre el comprador (`POST /chat/sessions`) o se crea sola al comprar.
- Mensajes por **Socket.IO** (`joinChat`, `sendMessage` → `newMessage`). El historial se lee por REST.
- **Filtro de seguridad**: si un mensaje contiene enlaces, insultos o 8+ dígitos (también escritos en palabras o separados), se guarda censurado como `[MENSAJE OCULTO: …]` y el remitente suma un *strike*. **Con 3 strikes la cuenta se banea** y se desconecta.
- **Etapas** (`stage`, para las pestañas del vendedor): `CONSULTA_NUEVA` → `POR_CONCRETAR` (al 5º mensaje) → `VENTA_CONCLUIDA` (al pagarse una orden). Solo avanza.
- Si el destinatario no está conectado, recibe una notificación (y un email).

## 10. Notificaciones

Se crean en eventos clave (orden creada, pago confirmado, cambio logístico, disputa, KYC, reseña nueva, mensaje sin leer, plan actualizado, cambio de estado de cuenta). Cada una tiene `type` (`ORDER`, `PAYMENT`, `SYSTEM`, `CHAT`) y un `link` sugerido para navegar (p. ej. `/orders/<id>`, `/chat/<sessionId>`). Se consultan por **polling**; cada una se envía además por email.

## 11. Gamificación de compradores

El día 1 de cada mes se recalcula `tierLevel` según lo comprado (órdenes liberadas) en el último mes: `FRECUENTE` (< 1.000 Bs), `ACTIVO` (≥ 1.000), `DESTACADO` (≥ 5.000), `PREMIUM` (≥ 10.000). Hoy es solo informativo.

## 12. Administración

ADMIN tiene: estadísticas (usuarios, órdenes, fondos en escrow), lista de usuarios, banear/reactivar, resetear strikes, cola de KYC pendientes, alta y verificación de repartidores, tarifas de delivery e interciudad, gestión de envíos y reporte de liquidación, tarifas y ventas de destacados, CRUD de categorías (con medidas de ropa), reindexar el buscador, crear y editar planes, tickets y disputas, moderación de reseñas y el log de auditoría de todas las mutaciones.
