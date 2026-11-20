# 03 · Guía de consumo de la API para el frontend

La referencia exacta de cada endpoint (body, respuesta, errores) está en **Swagger** (`/api/docs`) y en `docs/openapi.json`. Esta guía cubre lo que Swagger no explica: cómo encadenar las llamadas, cómo manejar sesión, errores y tiempo real, y qué usa cada pantalla.

## 1. Cliente HTTP

- **Base URL:** `http://localhost:4000` (sin prefijo `/api`). Configurable por variable de entorno del front.
- **CORS:** el backend solo acepta el origen definido en `FRONTEND_URL` (por defecto `http://localhost:3000`).
- **Headers:** `Content-Type: application/json` y `Authorization: Bearer <accessToken>` en endpoints protegidos.

```ts
// api.ts (axios)
import axios from 'axios';

export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:4000' });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (error) => {
    const status = error.response?.status;
    const data = error.response?.data as { statusCode: number; message: string | string[]; error?: string } | undefined;
    if (status === 401 && !error.config.url?.startsWith('/auth/')) {
      localStorage.removeItem('accessToken');      // token vencido, cuenta baneada o eliminada
      window.location.href = '/login';
    }
    // Normalizar: message puede ser string o string[] (validación de DTO)
    const messages = Array.isArray(data?.message) ? data!.message : [data?.message ?? 'Error de conexión'];
    return Promise.reject({ status, messages, raw: data });
  },
);
```

## 2. Sesión y autenticación

| Paso | Llamada | Qué guardar / hacer |
|---|---|---|
| Registro | `POST /auth/register` | Guardar `accessToken` y `user` (id, email, roles). Ya queda logueado. |
| Login | `POST /auth/login` | Si la respuesta trae `accessToken` → listo. Si trae `tempToken` → pantalla de código 2FA. |
| 2FA | `POST /auth/2fa/verify` con `Authorization: Bearer <tempToken>` y `{ token: '123456' }` | Guardar el `accessToken` devuelto. El tempToken vence a los 5 min. |
| Logout | — | Borrar el token local (no hay endpoint). |
| Olvidé mi contraseña | `POST /auth/forgot-password { email }` | Mostrar siempre "revisa tu correo". |
| Reset | Ruta del front `/reset-password?token=…` → `POST /auth/reset-password { token, password }` | Validar en el front la misma regla de fortaleza del registro. |

- **No hay refresh token.** El JWT dura 7 días; ante un 401 redirigir a login.
- **Roles y perfil:** al iniciar la app (y después de `upgrade-to-seller`) llamar a `GET /users/me`: trae `roles`, `buyerProfile`, `sellerProfile` (tienda, `kycStatus`, `hasBankAccount`, `pickupAddress`, plan), `deliveryProfile` (repartidor) y `staffMembership` (encargado). Los cambios de rol aplican desde el siguiente request, sin re-login.
- **Editar perfil:** foto y preferencias con `PATCH /users/me`; datos de la tienda con `PATCH /stores/profile`.

## 3. Errores

Todos los errores tienen la forma `{ statusCode, message, error? }`. El `message` está en español y es apto para mostrar al usuario, salvo:

- **400 de validación:** `message` es un **array**, en inglés o español según la regla (`"phone must be a valid phone number"`, `"property foo should not exist"`). Mostrar la lista o mapear por campo.
- **401 sin token:** `{ "statusCode": 401, "message": "Unauthorized" }`.
- **429:** `"ThrottlerException: Too Many Requests"` → mostrar "Demasiados intentos, espera un momento".
- **500:** mensaje genérico; puede indicar caída de la pasarela de pagos o del storage.

Cada endpoint lista en Swagger los mensajes exactos posibles por código, para poder mapearlos a textos o acciones de UI (p. ej. `"Debes tener el KYC aprobado antes de publicar productos."` → botón "Verificar identidad").

### Rate limits que afectan UX

| Endpoint | Límite |
|---|---|
| Global (todas las rutas) | 100 req/min por IP |
| `POST /auth/login` | 5/min |
| `POST /auth/2fa/enable`, `/auth/2fa/verify` | 5/min |
| `POST /auth/kyc/upload` | 3/hora |
| `POST /storage/upload`, `/storage/upload-multiple` | 10/min |
| Chat (Socket.IO) | 20 mensajes / 10 s, 30 joins / 10 s, 30 conexiones / min por IP |

## 4. Tipos de datos

- **Montos (`Decimal`) llegan como string**: `price: "5500.5"`, `totalAmount: "11001"`. Convertir con `Number()` para calcular o formatear (`Intl.NumberFormat('es-BO', { style: 'currency', currency: 'BOB' })`). En los requests se mandan como number.
  Excepciones que ya vienen como number: `averageRating`, `totalReviews`, contadores, `stockAvailable`, `quantity`.
- **Fechas**: ISO-8601 UTC. Mostrar en hora de Bolivia (`America/La_Paz`).
- **Campos opcionales**: llegan como `null` (no se omiten).
- **Validación estricta**: no mandar campos que el DTO no declare (p. ej. no reenviar el objeto completo de un producto en un PATCH; mandar solo los campos editables).

### Enums

| Enum | Valores |
|---|---|
| `Role` | `ADMIN`, `SUPPORT`, `SELLER`, `BUYER`, `DELIVERY`, `STORE_MANAGER` |
| `AccountStatus` | `PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `BANNED` |
| `BolivianDepartment` | `LA_PAZ`, `COCHABAMBA`, `SANTA_CRUZ`, `ORURO`, `POTOSI`, `TARIJA`, `CHUQUISACA`, `BENI`, `PANDO` |
| `KycStatus` | `UNVERIFIED`, `PENDING`, `APPROVED`, `REJECTED`, `MANUAL_REVIEW` |
| `ProductStatus` | `ACTIVE`, `PAUSED`, `BANNED` |
| `DeliveryStatus` | `AWAITING_STORE`, `READY_FOR_PICKUP`, `ASSIGNED`, `PICKED_UP`, `WITH_CARRIER`, `AT_DEST_CITY`, `IN_TRANSIT`, `DELIVERED`, `FAILED_DELIVERY`, `RETURNED_TO_STORE` |
| `IntentStatus` (QR) | `AWAITING_PAYMENT`, `PAID`, `EXPIRED`, `PARTIALLY_REFUNDED`, `REFUNDED` |
| `MessageKind` | `BUYER`, `SELLER`, `STAFF`, `AUTO_REPLY`, `SYSTEM` |
| `FeaturedTarget` / `PlacementStatus` | `PRODUCT`, `STORE` / `AWAITING_PAYMENT`, `SCHEDULED`, `ACTIVE`, `EXPIRED`, `CANCELLED` |
| `PaymentStatus` | `AWAITING_QR`, `HELD_IN_ESCROW`, `PROCESSING_PAYOUT`, `RELEASED_TO_SELLER`, `REFUNDED`, `DISPUTED` |
| `ChatStage` | `CONSULTA_NUEVA`, `POR_CONCRETAR`, `VENTA_CONCLUIDA`, `CERRADO_DISPUTA` |
| `OfferDiscountType` / `OfferStatus` | `PERCENTAGE`, `FIXED_AMOUNT` / `ACTIVE`, `EXPIRED`, `SOLD_OUT`, `CANCELLED` |
| `SubscriptionTier` | `PARTICULAR`, `SEGUNDA_MANO`, `OFICIAL` |
| `BuyerTier` | `FRECUENTE`, `ACTIVO`, `DESTACADO`, `PREMIUM` |
| `SupportEntityType` (usables) | `ORDER`, `REVIEW` |
| `SupportTicketStatus` | `OPEN`, `IN_PROGRESS`, `RESOLVED`, `CLOSED` |
| Notificación `type` | `SYSTEM`, `ORDER`, `PAYMENT`, `CHAT` |

### Textos sugeridos para estados

| `paymentStatus` | Comprador | Vendedor |
|---|---|---|
| `AWAITING_QR` | Pendiente de pago | Esperando pago |
| `HELD_IN_ESCROW` | Pagado (protegido) | Pagado — prepara el envío |
| `PROCESSING_PAYOUT` | Completado | Transfiriendo a tu cuenta |
| `RELEASED_TO_SELLER` | Completado | Cobrado |
| `REFUNDED` | Cancelado / reembolsado | Cancelado |
| `DISPUTED` | En disputa | En disputa (fondos congelados) |

## 5. Subida de archivos

Siempre en dos pasos: **subir → usar la URL**.

```ts
const fd = new FormData();
files.forEach((f) => fd.append('files', f));   // máx. 5, 5 MB c/u
fd.append('context', 'products');               // products | profiles | chat | documents | categories
const { data } = await api.post('/storage/upload-multiple', fd); // { urls: string[] }
await api.post('/products', { ...form, imageUrls: data.urls });
```

- No setear `Content-Type` a mano con FormData (el navegador agrega el boundary).
- KYC es distinto: `POST /auth/kyc/upload` recibe directamente `file` + `ci` en el mismo multipart.
- Errores: 413 `File too large`, 400 `Unexpected field` (más de 5 archivos o nombre de campo incorrecto).

## 6. Pago con QR (pantalla de checkout)

1. `POST /orders` o `POST /cart/checkout` → por cada orden: `order.id`, `qrData.qrImageBase64`, `qrData.expirationDate`.
2. Mostrar el QR: si `qrImageBase64` no empieza con `data:`, usar `src={\`data:image/png;base64,${qrImageBase64}\`}`. Mostrar cuenta regresiva hasta `expirationDate` (15 min).
3. Polling cada 3–5 s a `GET /orders/:id` hasta `paymentStatus === 'HELD_IN_ESCROW'` → pantalla de éxito. Si vence y sigue `AWAITING_QR`, mostrar "QR vencido" (el backend la pasará a `REFUNDED`).
4. Checkout del carrito: si `errors.length > 0`, mostrar qué ítems no se pudieron comprar (quedan en el carrito).
5. Mientras la orden esté en `AWAITING_QR` se puede ofrecer **Cancelar** (`POST /orders/:id/cancel`). Si el comprador igual paga después, el backend devuelve el dinero y lo notifica.

## 7. Chat (Socket.IO)

```ts
import { io } from 'socket.io-client';

const socket = io(API_URL, { auth: { token: accessToken }, transports: ['websocket'] });

socket.on('connect', () => socket.emit('joinChat', { chatSessionId }));
socket.on('newMessage', (msg: Message) => appendMessage(msg)); // también llegan los propios
socket.on('error', (text: string) => toast(text));
socket.on('disconnect', (reason) => {
  // Si fue el servidor ("io server disconnect"): token inválido, cuenta no activa o baneo por strikes → no reconectar, ir a login
});

function send(content: string) {
  socket.emit('sendMessage', { chatSessionId, content }); // máx. 2000 caracteres
}
```

| Evento | Dirección | Payload |
|---|---|---|
| `joinChat` | cliente → servidor | `{ chatSessionId }` (hay que unirse antes de recibir mensajes de esa sesión) |
| `sendMessage` | cliente → servidor | `{ chatSessionId, content }` |
| `newMessage` | servidor → sala | `Message` (`id, content, flaggedByFilter, createdAt, chatSessionId, senderId`) |
| `error` | servidor → cliente | string: `No autenticado`, `No tienes acceso a este chat`, `Demasiadas solicitudes, espera un momento`, `Estás enviando mensajes demasiado rápido, espera un momento`, `Tu cuenta no está activa. No puedes enviar mensajes.`, `Tu cuenta ha sido suspendida por infracciones repetidas.` |

- Historial: `GET /chat/sessions/:id/messages?limit=50` (ascendente). Para más antiguos, `before=<createdAt del más viejo>`.
- Para alinear burbujas: `msg.senderId === user.id` → propio.
- Mostrar `flaggedByFilter: true` con estilo de advertencia; avisar al usuario que no comparta teléfonos ni enlaces (cada infracción suma un strike; con 3 se banea la cuenta).
- No hay eventos de "escribiendo", "leído" ni cambio de etapa: refrescar `GET /chat/sessions` y `/counts` al recibir `newMessage` o al volver a la bandeja.

## 8. Notificaciones

Polling a `GET /notifications?limit=1` cada 30–60 s y usar `total` como badge. La campana lista `GET /notifications/history`. Al abrir una: `PATCH /notifications/:id/read` y navegar a `link` si viene.

## 9. Pantallas por rol y endpoints

### Público

| Pantalla | Endpoints |
|---|---|
| Home / catálogo | `GET /categories`, `GET /products` (con `page` o `cursor`), `GET /stores/top-rated?city=` |
| Detalle de producto | `GET /products/:id`, `GET /reviews/product/:id` |
| Página de tienda | `GET /stores/:sellerId`, `GET /products?sellerId=`, `GET /reviews/seller/:sellerId` |
| Login / registro / recuperar | `/auth/*` |

### Público / Home

| Pantalla | Endpoints |
|---|---|
| Portada | `GET /home/featured?type=products|stores&department=&city=` (pagados primero con `sponsored: true`, luego los más vistos) |
| Catálogo de una tienda | `GET /stores/:sellerId`, `GET /stores/:sellerId/catalog?groupBy=day&cursor=` (más recientes primero, con `publishedAt`) |
| Vistas | `POST /analytics/views { type: PRODUCT|STORE, id }` al abrir un producto o una tienda |

### Comprador (`BUYER`)

| Pantalla | Endpoints |
|---|---|
| Direcciones | `GET/POST /users/me/addresses`, `PATCH/DELETE /users/me/addresses/:id` |
| Carrito | `GET /cart`, `POST /cart/items`, `DELETE /cart/items/:itemId` |
| Checkout | `POST /cart/checkout { addressId }` o `POST /orders { productId, quantity, addressId }` → mostrar el QR único; `GET /orders/:id` (polling de `paymentIntent.status` / `paymentStatus`) |
| Mis compras | `GET /orders/my-purchases?page=&limit=`, `GET /orders/:id`, `POST /orders/:id/cancel` (cancela todo el checkout si no pagó) |
| Seguimiento | `GET /orders/:id` (`shipment.status`, repartidor, `confirmationDeadline`), `GET /orders/:id/delivery-code` (PIN) → `POST /orders/:id/confirm-receipt` o `POST /orders/:id/dispute` · `GET /support/my-tickets` |
| Reseñar | `POST /reviews/order/:orderId` (solo `RELEASED_TO_SELLER`), `GET /reviews/mine`, `PATCH /reviews/:id`, `DELETE /reviews/mine/:id` |
| Chat | `POST /chat/sessions` (trae `autoReply`), `GET /chat/sessions?role=buyer`, `GET /chat/sessions/:id/messages`, Socket.IO |
| Ser vendedor | `POST /users/upgrade-to-seller` |
| Cuenta | `GET /users/me`, `PATCH /users/me`, `POST /users/export-data`, `POST /users/delete-account` |

### Vendedor (`SELLER`)

| Pantalla | Endpoints |
|---|---|
| Onboarding | `PATCH /stores/profile` (incluye **dirección de recojo** y respuesta automática), `POST /auth/kyc/upload`, `PATCH /stores/bank-details`, `GET /stores/bank-details`, `GET /users/me` (estado) |
| Seguridad | `POST /auth/2fa/generate`, `POST /auth/2fa/enable`, `POST /auth/2fa/disable` |
| Mis productos | `GET /products/mine?status=`, `GET /categories/subcategories/:id/measurement-fields` (medidas de ropa), `POST /storage/upload-multiple`, `POST /products`, `PATCH /products/:id`, `PATCH /products/:id/status`, `DELETE /products/:id` |
| Ofertas | `POST /offers`, `GET /offers/mine`, `PATCH /offers/:id/cancel` |
| Ventas | `GET /orders/my-sales?page=&limit=`, `GET /orders/:id`, `PATCH /orders/:id/ready` (listo para el repartidor) |
| Encargados | `GET/POST /stores/staff`, `PATCH/DELETE /stores/staff/:id`, `GET /stores/staff/metrics?from=&to=&granularity=hour|day` |
| Destacados | `GET /featured/rates`, `GET /featured/availability`, `POST /featured/placements` (QR), `GET /featured/placements/mine` |
| Cobros | `GET /payments/my-payouts` |
| Plan | `GET /stores/subscription/plans`, `POST /stores/subscription/upgrade` (muestra QR) |
| Bandeja de chat | `GET /chat/sessions?role=seller&stage=…`, `GET /chat/sessions/counts?role=seller`, evento WS `newChatSession` / `storeMessage` |
| Reseñas recibidas | `GET /reviews/seller/:sellerId`, `POST /reviews/:id/reply`, `POST /support` (reportar) |

### Encargado de tienda (`STORE_MANAGER`)

| Pantalla | Endpoints |
|---|---|
| Bandeja de chat | `GET /chat/sessions?role=seller`, `GET /chat/sessions/:id/messages`, Socket.IO (`joinChat`, `sendMessage`, recibe `newChatSession` / `storeMessage`) |
| Pedidos | `GET /orders/my-sales`, `PATCH /orders/:id/ready` (si tiene `canPrepareOrders`) |
| Mi desempeño | `GET /stores/staff/me/metrics` |

### Repartidor (`DELIVERY`)

| Pantalla | Endpoints |
|---|---|
| Pool | `GET /delivery/available`, `POST /delivery/shipments/:id/claim` |
| Mis envíos | `GET /delivery/shipments?status=`, `GET /delivery/shipments/:id` |
| Recojo | `POST /delivery/orders/:orderId/pickup` (por tienda) |
| Salida | `POST /delivery/shipments/:id/start` (local) · `POST /delivery/shipments/:id/dispatch` (interciudad) |
| Entrega | `POST /delivery/shipments/:id/deliver { code, proofPhotoUrl? }` · `POST /delivery/shipments/:id/fail { reason }` |

### Admin (`ADMIN`)

| Pantalla | Endpoints |
|---|---|
| Dashboard | `GET /support/stats` |
| Usuarios | `GET /admin/users`, `PATCH /admin/users/:userId/status`, `PATCH /admin/users/:userId/strikes/reset` |
| KYC | `GET /admin/kyc-pending?status=PENDING o MANUAL_REVIEW`, `PATCH /admin/kyc/:sellerId` |
| Repartidores | `POST/GET /admin/delivery/riders`, `PATCH /admin/delivery/riders/:id` |
| Tarifas de delivery | `GET/POST /admin/delivery/rates`, `DELETE /admin/delivery/rates/:id`, `GET/POST /admin/delivery/intercity-rates` |
| Envíos | `GET /admin/delivery/shipments`, `PATCH /admin/delivery/shipments/:id/assign`, `POST .../arrived`, `.../fail`, `.../retry`, `.../return`, `GET /admin/delivery/report` |
| Destacados | `GET/POST /admin/featured/rates`, `GET /admin/featured/placements`, `PATCH /admin/featured/placements/:id/cancel`, `GET /admin/featured/revenue` |
| Catálogo | CRUD `/categories` (con `requiresMeasurements` y `measurementFields`), `POST /products/reindex`, `DELETE /reviews/:id` |
| Planes | `POST /admin/subscriptions`, `PATCH /admin/subscriptions/:id` |
| Soporte y disputas | `GET /support/tickets?status=&entityType=&page=`, `PATCH /support/ticket/:id/resolve`, `PATCH /admin/orders/:orderId/resolve-dispute` |
| Auditoría | `GET /admin/audit-logs` |
