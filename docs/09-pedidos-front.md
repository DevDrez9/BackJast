# 09 · Respuesta a los pedidos del front (2026-10-15)

Respuesta al documento «Pedidos al back: funciones del front sin endpoint en la API v4». Referencia exacta de cada endpoint: `docs/openapi.json` (regenerado: 226 → 233 operaciones) o Swagger en `/api/docs`.

| # | Pedido | Estado | Endpoint |
|---|---|---|---|
| 1.1 | Cambiar celular con la sesión iniciada (el correo no se puede cambiar) | ✅ Hecho | `POST /users/me/contact-change`, `POST /users/me/contact-change/:changeId/confirm` |
| 1.2 | Recuperar la contraseña desde el teléfono | ✅ Opción A (código de 6 dígitos) | `POST /auth/forgot-password`, `POST /auth/reset-password { email, code, password }` |
| 1.3 | Ticket de soporte sin pedido ni reseña | ✅ Hecho | `POST /support { entityType: "GENERAL", topic, reason }` |
| 1.4 | La tienda escribe al comprador de una venta | ✅ Hecho | `POST /chat/sessions { orderId }` |
| 1.5 | Enlaces para compartir productos y tiendas | ✅ Back listo; falta dominio + datos de la app (ver abajo) | `GET /config/share`, `/p/:productId`, `/t/:sellerId`, `/.well-known/*` |
| 1.6 | Ganancias del repartidor | ✅ Hecho (sin liquidación: el pago es fuera de la app) | `GET /delivery/me/earnings` |
| 1.7 | Buscar órdenes (admin) | ✅ Hecho (+ detalle) | `GET /admin/orders`, `GET /admin/orders/:id` |
| 1.8 | Moderar productos (admin) | ✅ Hecho | `PATCH /admin/products/:id/status` |
| 1.9 | Servidor de pruebas vacío / login falla | ⚠️ Configuración (ver abajo) | — |

Nada existente cambió de forma: todo es aditivo. Los únicos cambios de comportamiento están en la sección «Qué cambia para lo que ya existe».

## 1. Migración de la base (OBLIGATORIA antes de desplegar)

```bash
npm run db:sql -- prisma/sql/2026-10-15-pedidos-front.sql
npx prisma generate
```

Idempotente y sin borrar datos: agrega `User.tokensValidAfter`, `SupportTicket.topic`, el valor `GENERAL` de `SupportEntityType` y las tablas `ContactChangeRequest` y `PasswordResetCode`.

> ⚠️ Desplegar el código sin correr el SQL rompe todas las rutas con sesión (el back lee `tokensValidAfter` al validar el token).

Variables de entorno nuevas (todas opcionales):

| Variable | Para qué |
|---|---|
| `VERIFICATION_CODE_SECRET` | Clave del HMAC de los códigos de 6 dígitos. Si falta se usa `JWT_SECRET`. |
| `PUBLIC_WEB_URL` | Dominio público de los enlaces para compartir (p. ej. `https://jota.bo`). Sin él, `GET /config/share` responde `enabled: false`. |
| `ANDROID_APP_PACKAGE`, `ANDROID_SHA256_CERT_FINGERPRINTS` | `assetlinks.json` (App Links). Huellas separadas por coma. |
| `IOS_APP_IDS` | `apple-app-site-association` (`TEAMID.bundle.id`, separados por coma). |
| `ANDROID_STORE_URL`, `IOS_STORE_URL` | Botones «Descargar» de la página pública. |

## 2. Detalle por pedido

### 1.1 Cambio de correo / celular

1. `POST /users/me/contact-change { phone, currentPassword }` → `201 { changeId, channel, sentTo, expiresAt }`.
   - **Correo:** no se puede cambiar desde el 2026-12-22. Con `email` responde `400 El correo de la cuenta no se puede cambiar`.
   - **Celular:** no hay proveedor de SMS, así que el código va al **correo de la cuenta** (`channel: "EMAIL"`, `sentTo` enmascarado). Cuando se contrate SMS se cambia en el back sin tocar el front.
   - Errores: `400` falta el celular / igual al actual · `401 La contraseña actual no es correcta` · `409 El celular ya está en uso` · `429` más de 3 solicitudes por hora.
   - Pedir otro código anula el anterior.
2. `POST /users/me/contact-change/:changeId/confirm { code }` → `200` el perfil (`GET /users/me`) **+ `accessToken`**.
   - Código de 6 dígitos, 10 minutos, 5 intentos (`Código incorrecto`, `El código venció. Pide uno nuevo.`, `Demasiados intentos. Pide un código nuevo.`).
   - **Revoca todas las sesiones**, incluida la que hizo la llamada: el front debe guardar el `accessToken` nuevo de la respuesta. Las demás sesiones reciben 401 `Tu sesión expiró. Inicia sesión de nuevo.` y los sockets se cierran.
   - Se avisa al correo de la cuenta.

### 1.2 Contraseña con código (opción A)

- `POST /auth/forgot-password` sigue igual, pero el correo ahora trae **un código de 6 dígitos** además del enlace. Ambos vencen en 15 min.
- `POST /auth/reset-password` acepta `{ token, password }` (como antes) **o** `{ email, code, password }`. 5 intentos por código, un solo uso. Errores 401: `Código inválido o vencido`, `Demasiados intentos. Pide un código nuevo.`
- El front puede quitar la pantalla de «pegar el enlace» y pedir correo + código + contraseña nueva.

### 1.3 Ticket GENERAL

```json
POST /support
{ "entityType": "GENERAL", "topic": "ACCOUNT", "reason": "texto", "imageUrls": [] }
```

- `topic`: `ACCOUNT` | `PAYOUT` | `RIDER` | `OTHER` (obligatorio en GENERAL). `relatedEntityId` no se envía (el back guarda el id de quien escribe).
- Máximo 3 consultas GENERAL abiertas por usuario. No toca órdenes ni fondos. Se avisa a los usuarios ADMIN/SUPPORT.
- Soporte la cierra con `PATCH /support/ticket/:id/resolve { resolutionNote }` (DISMISS o sin acción; cualquier acción de dinero da 400). El usuario ve la nota en «Mis tickets» y le llega en la notificación.
- Aparece en `GET /support/my-tickets` y en `GET /support/tickets?entityType=GENERAL`; en el listado del admin `related` trae `buyerEmail`, `userName`, `phone` y, si tiene tienda, `sellerId`/`storeName`.

### 1.4 Chat iniciado por la tienda

`POST /chat/sessions { orderId }` (dueño o encargado activo de la tienda de esa orden; la orden debe estar pagada). Devuelve la misma sesión única (comprador, tienda, producto) que usa el comprador — si ya existía la devuelve con `isNew: false` y la vincula a la orden. Sin respuesta automática. Si es nueva, el comprador recibe el evento WS `newChatSession`. El filtro de contenido y los strikes se aplican igual.

Errores: `403 Solo la tienda de la orden (dueño o encargado) puede iniciar este chat` · `400 La orden todavía no fue pagada` · `404 Orden no encontrada`.

El front puede mostrar siempre el botón de chat en el detalle de la venta.

### 1.5 Compartir

El back ya sirve:

- `GET /config/share` → `{ enabled, productUrlTemplate, storeUrlTemplate, androidPackage, iosAppIds, … }`. Con `enabled: false` el front **no** muestra «Compartir».
- `GET /p/:productId` y `GET /t/:sellerId` → página pública mínima con vista previa (Open Graph) y botones de descarga. Producto pausado/bajado o tienda eliminada → 404 «ya no está disponible».
- `GET /.well-known/assetlinks.json` y `GET /.well-known/apple-app-site-association`.

**Lo que falta (infraestructura, no código):** apuntar el dominio de `PUBLIC_WEB_URL` (o su proxy) al back para `/p/*`, `/t/*` y `/.well-known/*`, y cargar en el `.env` el paquete Android + SHA-256 del certificado de firma (y el App ID de iOS). El front registra el `intent-filter` con `autoVerify` para `https://<dominio>/p/*` y `/t/*`.

### 1.6 Ganancias del repartidor

`GET /delivery/me/earnings?from=&to=&groupBy=day|week` (rol DELIVERY). Misma regla que una fila de `GET /admin/delivery/report`: `deliveries`, `pickups`, `dropoffs`, `priorityDeliveries`, `fees`, `priorityFees`, más `failed` (entregas fallidas que registró), `pickupStops` (recojos en tiendas de sus rutas estándar) e `items[]` por día o semana (lunes) en hora de Bolivia. Por defecto, últimos 30 días; máximo 366.

**No hay `pendingSettlement` / `settled`:** el pago al repartidor se hace fuera de la app (`paidOutsideApp: true`), así que el back no lleva saldo ni liquidaciones. `fees` es la referencia de lo cobrado al comprador por el delivery de sus envíos; el front debería rotularlo así (p. ej. «Delivery cobrado en tus envíos») y no como saldo a cobrar.

### 1.7 Buscar órdenes (admin)

`GET /admin/orders?q=&status=&paymentStatus=&sellerId=&buyerId=&from=&to=&page=&limit=` → `{ data, total, page, limit }`.

- `q`: código de la orden (**el id completo o sus primeros caracteres, con o sin `#JST-`**; también el id del pago o del envío), correo o celular del comprador o de la tienda, o nombre de la tienda.
- Cada fila: producto, tienda (con contacto), comprador (con contacto), envío, pago y `openTicketId`.
- `GET /admin/orders/:id` → misma forma que `GET /orders/:id` (sin QR ni PIN) + `tickets`.

> Si el `#JST-…` del front no sale del comienzo del id de la orden, avisar cómo se arma para que la búsqueda lo reconozca.

### 1.8 Moderar productos (admin)

`PATCH /admin/products/:id/status { status: "BANNED" | "ACTIVE", reason }` (reason 5–500 caracteres).

- **BANNED:** sale del catálogo, del buscador y de los carritos; la tienda no lo puede reactivar; las órdenes ya pagadas siguen su curso.
- **ACTIVE:** solo desde BANNED. Si la tienda hoy no cumple las condiciones para publicar (KYC, cuenta bancaria, cupo de su plan) queda **PAUSED** (no se salta el plan) y la tienda lo activa cuando pueda.
- Se notifica a la tienda con el motivo y queda en `/admin/audit-logs` (entity `PRODUCTS`, con el estado anterior).

### 1.9 Servidor de pruebas

Revisado en el `.env` del proyecto: **`NODE_ENV="production"`**. Con eso el seed ignora `SEED_TEST_ACCOUNTS` a propósito («SEED_TEST_ACCOUNTS ignorado: NODE_ENV=production»), así que no se crean las cuentas `+59170000003` / `Jota12345!` ni sus productos: eso explica el login fallido y el catálogo vacío (el listado sin texto de búsqueda sale de Postgres, no de MeiliSearch).

En el servidor de pruebas:

```bash
npm run db:sql -- prisma/sql/2026-10-15-pedidos-front.sql
NODE_ENV=development SEED_TEST_ACCOUNTS=true npx prisma db seed
```

Si después de eso la búsqueda con texto sale vacía, reindexar MeiliSearch (`POST /products/reindex`, ya está en el panel del admin). Nunca correr el seed de pruebas contra la base de producción.

## 3. Qué cambia para lo que ya existe

| Cambio | Efecto |
|---|---|
| Restablecer la contraseña (enlace o código) **cierra las sesiones abiertas** | Los otros dispositivos reciben 401 y deben iniciar sesión. Es la razón de ser de recuperar una cuenta. |
| `POST /auth/reset-password` tiene rate limit (10/min) | Antes no tenía. |
| `POST /support`: `imageUrls` máximo 10 | El front manda hasta 3. |
| `POST /chat/sessions`: `productId` pasa a opcional si se manda `orderId` | El comprador sigue mandando `productId` igual que antes. |
| Auditoría | Ya no guarda `currentPassword`/`newPassword` en claro (antes el cambio de contraseña los dejaba en `AuditLog.newData`), ni códigos numéricos de verificación/PIN. |
| `POST /auth/change-password` | Sin cambios: no revoca sesiones (sigue como antes). |

## 4. Verificación

- `tsc --noEmit` sin errores; arranque del grafo de módulos (DI) OK.
- 70 suites de Jest pasan (las 61 existentes + 9 nuevas): cambio de contacto, código de contraseña, revocación de sesiones, consultas GENERAL, chat desde la orden, ganancias del repartidor, búsqueda de órdenes, moderación y enlaces para compartir.
- Respaldo previo: `Claude outputs/src-backup-pre-pedidos-front-2026-10-15.tar.gz`.
