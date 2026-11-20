# Guía para el front: lo nuevo del back (pedidos del 15-10-2026)

**Para:** equipo de `jota_store` (Flutter) · **Responde a:** «Pedidos al back: funciones del front sin endpoint en la API v4»
**Referencia exacta:** `docs/openapi.json` (233 operaciones) o Swagger en `/api/docs`

El back ya tiene todo lo que estaba en «Pedidos al back» (1.1 a 1.8). Esta guía dice qué tiene que hacer el front con cada cosa: pantallas, llamadas, respuestas y mensajes de error exactos. Lo existente no cambió de forma; lo nuevo son endpoints o campos agregados.

---

## 0. Antes de empezar

### Formato de los errores (igual que siempre)

```json
{ "statusCode": 400, "message": "Código incorrecto", "error": "Bad Request" }
```

En los errores de validación `message` es un arreglo de textos. Los mensajes de esta guía son **exactos**: se pueden comparar o mostrar tal cual.

### Nuevo 401 global: sesión revocada

Ahora el back puede **revocar sesiones** (al cambiar correo/celular o al restablecer la contraseña). Un token revocado responde:

```json
{ "statusCode": 401, "message": "Tu sesión expiró. Inicia sesión de nuevo.", "error": "Unauthorized" }
```

**Qué hacer:** tratarlo como cualquier 401 → borrar el token guardado, desconectar el socket y llevar al login. Al cambiar correo/celular el back además cierra los sockets abiertos del usuario; en cualquier caso, reconectar con un token viejo es rechazado.

---

## 1. Checklist

| # | Tarea del front | Prioridad | Dónde |
|---|---|---|---|
| 1 | «Cambiar correo» y «Cambiar celular» en Mis datos | Alta | §2 |
| 2 | Recuperar contraseña con **código** (quitar «pegar el enlace») | Alta | §3 |
| 3 | Manejar el 401 «Tu sesión expiró…» en el interceptor HTTP | Alta | §0 |
| 4 | «Otro problema» en Ayuda y reclamos | Media | §4 |
| 5 | Botón de chat **siempre** visible en el detalle de la venta (tienda) | Media | §5 |
| 6 | Pestaña «Ganancias» en el panel del repartidor | Media | §6 |
| 7 | Admin: buscador de órdenes + detalle | Media | §7 |
| 8 | Admin: «Bajar publicación» / «Restituir» en el detalle del producto | Media | §8 |
| 9 | «Compartir» producto/tienda, **solo si** `GET /config/share` dice `enabled: true` | Media (espera dominio) | §9 |
| 10 | Admin: «Pagos a tiendas fallidos» + botón «Reintentar pago» | Alta (admin) | §12 |

---

## 2. Cambiar correo o celular (Mis datos)

Hoy «Mis datos» muestra *«El correo y el celular todavía no se pueden cambiar desde la app.»* → reemplazar por dos acciones: **Cambiar correo** y **Cambiar celular**. Mismo flujo para los dos, en 2 pasos.

### Paso 1: pedir el código

`POST /users/me/contact-change` (con sesión)

```json
{ "email": "nuevo@correo.com", "currentPassword": "Password123!" }
```
o
```json
{ "phone": "+59171234567", "currentPassword": "Password123!" }
```

- Mandar **solo uno** de los dos (`email` o `phone`).
- Celular en formato internacional `+591` + 8 dígitos (igual que el registro).

Respuesta `201`:

```json
{
  "changeId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "channel": "EMAIL",
  "sentTo": "nu***@correo.com",
  "expiresAt": "2026-10-15T18:10:00.000Z"
}
```

- **Cambiar correo:** el código llega al **correo nuevo**.
- **Cambiar celular:** el back todavía no tiene SMS, así que el código llega al **correo de la cuenta**. Hoy `channel` siempre es `"EMAIL"`. Mostrar el texto con `sentTo`, p. ej. *«Te enviamos un código a nu\*\*\*@correo.com»*. Si más adelante llega `"SMS"`, decir *«Te enviamos un SMS»*.
- Guardar `changeId` para el paso 2. Mostrar una cuenta regresiva hasta `expiresAt` (10 min).

| Código | `message` | Qué mostrar |
|---|---|---|
| 400 | `Envía el correo o el celular nuevo (uno a la vez)` | (no debería pasar si el formulario manda uno) |
| 400 | `El correo nuevo es igual al actual` / `El celular nuevo es igual al actual` | Tal cual, en el campo |
| 401 | `La contraseña actual no es correcta` | Tal cual, en el campo contraseña. **No** cerrar sesión por este 401 |
| 409 | `El correo ya está en uso` / `El celular ya está en uso` | Tal cual |
| 429 | `Demasiadas solicitudes de cambio. Intenta de nuevo en una hora.` | Tal cual (también puede llegar el 429 genérico del rate limit: 3 por hora) |

> ⚠️ Ojo con el interceptor: este endpoint devuelve **401 por contraseña incorrecta** con la sesión todavía válida. Distinguirlo por el mensaje (`La contraseña actual no es correcta`) o excluir esta ruta del «401 → login».

### Paso 2: confirmar con el código

`POST /users/me/contact-change/{changeId}/confirm` (con sesión)

```json
{ "code": "123456" }
```

Respuesta `200`: **el perfil completo (igual que `GET /users/me`) + `accessToken`**:

```json
{
  "id": "…",
  "email": "nuevo@correo.com",
  "phone": "+59170000001",
  "displayName": "Daniela Rojas",
  "roles": ["BUYER"],
  "…": "…resto de GET /users/me…",
  "accessToken": "eyJhbGciOi..."
}
```

**Muy importante:** al confirmar, el back **cierra todas las sesiones, incluida la actual**. El front tiene que:

1. Guardar el `accessToken` nuevo de la respuesta (reemplaza al anterior).
2. Reconectar el socket con el token nuevo.
3. Refrescar el perfil en pantalla con la respuesta.
4. Si cambió el celular: avisar *«Desde ahora inicias sesión con +591 7xxxxxxx»*.

Los otros dispositivos del usuario reciben el 401 de §0 y vuelven al login. Al correo anterior le llega un aviso de seguridad.

| Código | `message` | Qué hacer |
|---|---|---|
| 400 | `Código incorrecto` | Mostrar y dejar reintentar (máx. 5 intentos) |
| 400 | `El código venció. Pide uno nuevo.` | Botón «Enviar otro código» → volver al paso 1 |
| 400 | `Demasiados intentos. Pide un código nuevo.` | Igual |
| 400 | `La solicitud ya no está vigente. Pide un código nuevo.` | Igual (se pidió otro código después, o ya se usó) |
| 400 | `El código debe tener 6 dígitos` (validación) | Validar en el campo antes de enviar |
| 404 | `Solicitud no encontrada` | Volver al paso 1 |
| 409 | `El correo ya está en uso` / `El celular ya está en uso` | Alguien lo tomó entre medio: volver al paso 1 |

UI sugerida: campo de 6 dígitos con teclado numérico, «Reenviar código» (vuelve a llamar al paso 1 con los mismos datos; anula el código anterior).

---

## 3. Recuperar la contraseña con código (sin enlace)

El rodeo actual («pega el enlace del correo») ya no hace falta. El correo de recuperación ahora trae **un código de 6 dígitos** además del enlace.

### Flujo nuevo

**Pantalla 1 · «Olvidé mi contraseña»:** campo correo → `POST /auth/forgot-password`

```json
{ "email": "user@market.com" }
```

Respuesta `201` (siempre la misma, exista o no el correo):

```json
{ "message": "Si el correo existe, se enviará un enlace de recuperación" }
```

Pasar a la pantalla 2 con el correo ya cargado. Rate limit: 3 por minuto.

**Pantalla 2 · «Ingresa el código»:** código (6 dígitos) + contraseña nueva + repetir → `POST /auth/reset-password`

```json
{ "email": "user@market.com", "code": "123456", "password": "NuevaPassword123!" }
```

Respuesta `201`:

```json
{ "message": "Contraseña actualizada exitosamente" }
```

→ ir al login con un aviso *«Contraseña actualizada. Inicia sesión.»*

- Código y enlace vencen a los **15 minutos**. 5 intentos por código. Pedir otro correo anula el código anterior.
- Contraseña: mismas reglas que el registro (mín. 8, mayúscula, minúscula y número o símbolo).
- Restablecer **cierra las sesiones** de los otros dispositivos (y desbloquea la cuenta si estaba bloqueada por intentos fallidos).

| Código | `message` | Qué mostrar |
|---|---|---|
| 401 | `Código inválido o vencido` | Tal cual + «Enviar otro código» |
| 401 | `Demasiados intentos. Pide un código nuevo.` | Tal cual + «Enviar otro código» |
| 400 | `La contraseña debe contener mayúsculas, minúsculas, y al menos un número o símbolo` / `La contraseña debe tener al menos 8 caracteres` | En el campo |
| 400 | `El código debe tener 6 dígitos` | En el campo |

> Estos 401 vienen **sin sesión**: no aplicar el «401 → login» (el usuario ya está fuera).

El formato con enlace (`{ token, password }`) sigue funcionando igual, por si algún día se publica la web.

---

## 4. «Otro problema» en Ayuda y reclamos

Agregar la opción **«Otro problema»** junto a «Problema con un pedido» y «Reportar una reseña».

`POST /support` (con sesión, cualquier rol)

```json
{
  "entityType": "GENERAL",
  "topic": "ACCOUNT",
  "reason": "No puedo cambiar mi foto de perfil",
  "imageUrls": []
}
```

| `topic` | Texto sugerido en la app |
|---|---|
| `ACCOUNT` | Mi cuenta |
| `PAYOUT` | Cobros de mi tienda / un pago que no aparece |
| `RIDER` | Solicitud de repartidor |
| `OTHER` | Otro |

- **No** mandar `relatedEntityId` (el back lo llena solo).
- Fotos: igual que las disputas, hasta 3 con `POST /storage/upload` (`context=documents`) y las URLs en `imageUrls` (el back acepta hasta 10).
- `reason` se recorta a 1000 caracteres; poner `maxLength` en el campo.

Respuesta `201`: el ticket (`SupportTicketEntity`), con `entityType: "GENERAL"`, `topic` y `status: "OPEN"`.

| Código | `message` | Qué mostrar |
|---|---|---|
| 400 | `Ya tienes 3 consultas abiertas. Espera la respuesta de soporte antes de abrir otra.` | Tal cual |
| 400 | `topic debe ser ACCOUNT, PAYOUT, RIDER u OTHER` | (validación) |

**En «Mis reclamos»** (`GET /support/my-tickets`): las consultas GENERAL aparecen junto a las demás. Mostrar el `topic` como título (tabla de arriba) y, cuando `status` sea `RESOLVED`, la respuesta de soporte en `resolutionNote`. `refundedAmount` siempre es `null` en GENERAL.

**Admin (panel de tickets):**
- Filtro nuevo `GET /support/tickets?entityType=GENERAL`.
- En las GENERAL, `related` trae quién escribió: `buyerEmail`, `userName`, `phone` y, si tiene tienda, `sellerId` / `storeName` (útil en `PAYOUT`).
- Se responden con `PATCH /support/ticket/:id/resolve { "resolutionNote": "…" }` **sin acción** (o `DISMISS`). En GENERAL no mostrar las acciones de dinero (reembolso, liberar): el back responde `400 Las consultas GENERAL se cierran con una nota (DISMISS o sin acción)`.
- Hacer `resolutionNote` obligatorio en la UI para GENERAL (es la respuesta que ve el usuario y le llega en la notificación).

---

## 5. Chat de la tienda desde una venta

El rodeo actual (el botón solo aparece si ya existe la conversación) ya no hace falta.

En el **detalle de la venta** (dueño o encargado), el botón «Escribir al comprador» llama:

`POST /chat/sessions`

```json
{ "orderId": "…" }
```

Respuesta `201`: la sesión de chat (misma forma que hoy: `id`, `buyerId`, `sellerId`, `productId`, `orderId`, `stage`, …, `isNew`, `autoReply: null`). Después, igual que siempre: `joinChat { chatSessionId: id }` por Socket.IO y abrir la pantalla del chat.

- Si ya había conversación de ese comprador por ese producto, devuelve **la misma** (`isNew: false`). No se duplica.
- Si es nueva, el comprador recibe el evento WS `newChatSession` (ya lo escucha para las tiendas; ahora también puede llegarle al comprador → refrescar su lista de chats).
- El filtro de contenido y los strikes se aplican igual.
- El comprador sigue usando `{ "productId": "…" }` como antes. No mandar los dos campos.

Mostrar el botón cuando la orden **ya está pagada** (`paymentStatus` distinto de `AWAITING_QR`).

| Código | `message` |
|---|---|
| 400 | `La orden todavía no fue pagada` |
| 400 | `El comprador ya no está disponible` |
| 403 | `Solo la tienda de la orden (dueño o encargado) puede iniciar este chat` |
| 404 | `Orden no encontrada` |

---

## 6. Pestaña «Ganancias» del repartidor

`GET /delivery/me/earnings?from=2026-10-01&to=2026-10-31&groupBy=day` (rol DELIVERY)

- `from` / `to`: `YYYY-MM-DD` (hora de Bolivia). Sin ellos: últimos 30 días. Máximo 366 días.
- `groupBy`: `day` (por defecto) o `week` (semanas de lunes a domingo).

Respuesta `200`:

```json
{
  "from": "2026-10-01T04:00:00.000Z",
  "to": "2026-11-01T03:59:59.999Z",
  "groupBy": "day",
  "timezone": "America/La_Paz",
  "currency": "BOB",
  "riderType": "STANDARD",
  "paidOutsideApp": true,
  "deliveries": 12,
  "pickups": 3,
  "dropoffs": 12,
  "pickupStops": 20,
  "priorityDeliveries": 2,
  "fees": "180",
  "priorityFees": "50",
  "failed": 1,
  "items": [
    { "period": "2026-10-13", "deliveries": 4, "pickups": 1, "dropoffs": 4, "pickupStops": 6, "priorityDeliveries": 1, "fees": "70", "priorityFees": "25", "failed": 0 }
  ]
}
```

| Campo | Texto sugerido |
|---|---|
| `deliveries` | Envíos entregados |
| `dropoffs` | Entregas al comprador |
| `pickups` | Recojos (prioritarios / directos) |
| `pickupStops` | Recojos en tiendas de tus rutas |
| `priorityDeliveries` | Prioritarios |
| `failed` | Entregas fallidas |
| `fees` | **Delivery cobrado en tus envíos** |
| `priorityFees` | …de eso, prioritario |

**Importante para el texto de la pantalla:** al repartidor se le paga **fuera de la app** (`paidOutsideApp: true`). `fees` es lo que se cobró al comprador por el delivery de sus envíos, **no** un saldo a cobrar. No mostrarlo como «Tu saldo», «Por cobrar» ni «Ganaste X». Sugerencia de nota al pie: *«Los pagos se coordinan con JOTA fuera de la app.»* No existen `pendingSettlement` ni `settled`.

- Montos en string (Decimal), como en el resto de la API.
- `items` solo trae los días/semanas con actividad (rellenar los vacíos en el gráfico si hace falta).
- Errores: `400 Rango de fechas inválido`, `400 El rango máximo es de 366 días`, `403 No eres repartidor`.

---

## 7. Admin: buscar órdenes

Nuevo buscador en el panel del admin (para atender «mi pedido #JST-98440 no llegó» sin ticket).

`GET /admin/orders?q=&status=&paymentStatus=&sellerId=&buyerId=&from=&to=&page=1&limit=20`

| Parámetro | Qué es |
|---|---|
| `q` | Código de la orden (**el id completo o sus primeros caracteres, con o sin `#JST-`**; también sirve el id del pago o del envío), correo o celular del comprador o de la tienda, o nombre de la tienda |
| `status` | Estado de entrega (`DeliveryStatus`: `AWAITING_STORE`, `READY_FOR_PICKUP`, … `DELIVERED`, `FAILED_DELIVERY`, `RETURNED_TO_STORE`) |
| `paymentStatus` | `AWAITING_QR`, `HELD_IN_ESCROW`, `PROCESSING_PAYOUT`, `RELEASED_TO_SELLER`, `REFUNDED`, `DISPUTED` |
| `sellerId` | SellerProfile.id |
| `buyerId` | BuyerProfile.id o User.id |
| `from` / `to` | Fecha de creación, `YYYY-MM-DD` (hora de Bolivia) |
| `page` / `limit` | 20 por página por defecto, máx. 100 |

Respuesta `200` `{ data, total, page, limit }`, cada fila:

```json
{
  "id": "98440abc-…",
  "createdAt": "…",
  "totalAmount": "200",
  "quantity": 1,
  "size": "M",
  "serviceFeeAmount": "1",
  "deliveryStatus": "IN_TRANSIT",
  "paymentStatus": "HELD_IN_ESCROW",
  "confirmationDeadline": null,
  "paymentIntentId": "…",
  "shipmentId": "…",
  "product": { "id": "…", "title": "Polera oversize", "imageUrl": "…", "status": "ACTIVE" },
  "seller": { "id": "…", "storeName": "Tienda Don Pepe", "logoUrl": null, "email": "…", "phone": "…" },
  "buyer": { "id": "…", "userId": "…", "displayName": "Daniela Rojas", "email": "…", "phone": "…" },
  "shipment": { "id": "…", "status": "IN_TRANSIT", "deliveryType": "STANDARD", "isIntercity": false, "deliveryFee": "15", "intercityFee": "0", "deliveredAt": null, "destCity": "La Paz" },
  "paymentIntent": { "id": "…", "status": "PAID", "totalAmount": "216", "paidAt": "…", "qrExpiresAt": "…" },
  "openTicketId": null
}
```

- `openTicketId` ≠ null → la orden tiene una disputa abierta: botón «Ver disputa» que abre ese ticket.
- **Detalle:** `GET /admin/orders/:id` → misma forma que `GET /orders/:id` (sin el QR de pago ni el PIN) + `tickets` (disputas de la orden, la más reciente primero). Usarlo al tocar una fila. `404 Orden no encontrada`.
- `400 Rango de fechas inválido` si `from` > `to`.

> ❓ **Necesitamos saber cómo arma el front el código `#JST-…`.** El back asume que son los **primeros caracteres del id de la orden** (p. ej. `#JST-98440` → órdenes cuyo id empieza con `98440`). Si el front lo arma de otra forma (otro id, otra parte, en decimal…), avisar para ajustar la búsqueda; si no, el código que ve el cliente no va a encontrar la orden.

---

## 8. Admin: bajar o restituir una publicación

En el detalle del producto (vista admin): botón **«Bajar publicación»** (si `status` es `ACTIVE` o `PAUSED`) o **«Restituir»** (si es `BANNED`). Ambos piden un motivo.

`PATCH /admin/products/:id/status`

```json
{ "status": "BANNED", "reason": "Las fotos muestran un número de contacto" }
```

- `reason`: obligatorio, 5–500 caracteres. Se le envía a la tienda en la notificación.
- Respuesta `200`: el producto actualizado + `moderationReason`.

| Acción | Qué pasa |
|---|---|
| `BANNED` | Sale del catálogo, del buscador y de los carritos. La tienda no lo puede reactivar. Las órdenes ya pagadas siguen normal. |
| `ACTIVE` (solo desde `BANNED`) | Vuelve a publicarse **si la tienda cumple las condiciones** (KYC aprobado, cuenta bancaria, cupo de su plan). Si no, queda **`PAUSED`** y la tienda lo activa cuando pueda. **Mirar `status` en la respuesta** para mostrar *«Restituido y publicado»* o *«Restituido, quedó pausado (la tienda no tiene cupo/KYC)»*. |

| Código | `message` |
|---|---|
| 400 | `El producto ya está bajado` |
| 400 | `Solo se puede restituir un producto bajado por la plataforma` |
| 404 | `Producto no encontrado` |

**Lado de la tienda (ya existía, revisar):** en «Mis productos» un producto `BANNED` debe verse como «Bajado por JOTA», sin opción de activar (el back responde `400 Este producto fue bloqueado por la plataforma y no se puede reactivar`). La tienda recibe la notificación «Publicación dada de baja» con el motivo, con `link: /products/:id`.

---

## 9. Compartir producto y tienda

El back ya sirve los enlaces y las páginas públicas, pero **falta configurar el dominio** (infraestructura). Por eso el front tiene que preguntar antes de mostrar el botón.

`GET /config/share` (público)

```json
{
  "enabled": false,
  "baseUrl": null,
  "productUrlTemplate": null,
  "storeUrlTemplate": null,
  "androidPackage": null,
  "androidStoreUrl": null,
  "iosAppIds": [],
  "iosStoreUrl": null
}
```

Cuando esté configurado:

```json
{
  "enabled": true,
  "baseUrl": "https://jota.bo",
  "productUrlTemplate": "https://jota.bo/p/{productId}",
  "storeUrlTemplate": "https://jota.bo/t/{sellerId}",
  "androidPackage": "bo.jota.store",
  "…": "…"
}
```

**Qué hacer en el front:**

1. Al iniciar la app, pedir `GET /config/share` (cachearlo).
2. Si `enabled` es `false` → **no** mostrar «Compartir» (como ahora).
3. Si es `true` → volver a poner «Compartir» en el producto y en la tienda, con el enlace armado reemplazando `{productId}` / `{sellerId}` en las plantillas (no escribir el dominio a mano en el código).
4. Registrar el `intent-filter` con `android:autoVerify="true"` para `https://<dominio>/p/*` y `https://<dominio>/t/*` (y Associated Domains `applinks:<dominio>` en iOS). Al abrir un enlace: `/p/:id` → detalle del producto, `/t/:id` → tienda pública.

Lo que la página pública muestra si alguien abre el enlace sin la app: foto, título, precio y tienda (vista previa en WhatsApp/Facebook) y botones de descarga. Producto pausado/bajado o tienda eliminada → página «ya no está disponible».

**Lo que el back necesita del front para activarlo:**
- Nombre del paquete Android (`applicationId`).
- **SHA-256 del certificado de firma** de la app (el de Play App Signing si se publica en Play Store, y el de debug/release que usen para probar).
- Para iOS: Team ID + bundle id.

---

## 12. Admin: pagos a tiendas fallidos (agregado el 22-10)

Antes, si el pago a la tienda fallaba, el back lo reintentaba solo cada 10 minutos (con riesgo de pagar dos veces). Ahora la orden queda **retenida y marcada**, y se resuelve así:

| `payoutFailureCode` | Qué pasó | Cómo se resuelve |
|---|---|---|
| `NO_BANK_ACCOUNT` | La tienda no tiene cuenta bancaria | Solo: al guardar la cuenta (`PATCH /stores/bank-details`) el pago sale en ≤ 10 min. La tienda recibe el aviso «Configura tu cuenta bancaria». |
| `REJECTED` | El banco rechazó la transferencia | Solo, al corregir la cuenta; o el admin con «Reintentar pago». La tienda recibe «Fallo en depósito de fondos». |
| `GATEWAY_ERROR` | La pasarela no respondió (5 intentos) | Solo el admin, con «Reintentar pago» (no paga dos veces). |

**Panel del admin:**

- Lista: `GET /admin/orders?payoutFailed=true`. Cada fila trae `payoutFailedAt`, `payoutFailureCode`, `payoutFailureReason` y `payoutAttempt`.
- Botón **«Reintentar pago»** → `POST /admin/orders/:id/payout/retry` → `200 { "message": "Pago a la tienda reenviado" }`. Error: `400 La orden no tiene un pago fallido para reintentar`.
- Para `GATEWAY_ERROR` mostrar antes una confirmación: *«Revisa en la pasarela que el pago no haya salido.»*
- Los admins reciben la notificación «Pago a tienda fallido».

**Tienda:** en «Mis ventas» / detalle de la venta, si `paymentStatus` es `HELD_IN_ESCROW` y `payoutFailedAt` no es null, mostrar *«Pago pendiente: configura o revisa tu cuenta bancaria»* con un acceso a «Cuenta bancaria».

---

## 10. Cambios en cosas que ya existían

| Qué | Antes | Ahora |
|---|---|---|
| Restablecer contraseña (enlace o código) | No cerraba sesiones | Cierra las sesiones de los otros dispositivos (401 de §0) |
| `POST /auth/reset-password` | Sin límite | 10 por minuto |
| `POST /auth/reset-password` body | `{ token, password }` | `{ token, password }` **o** `{ email, code, password }` |
| `POST /support` | Solo `ORDER` / `REVIEW` | + `GENERAL` (con `topic`); `imageUrls` máx. 10 |
| `SupportTicket` | — | Campo nuevo `topic` (null salvo en GENERAL) |
| `POST /chat/sessions` | Solo `{ productId }` | `{ productId }` (comprador) **o** `{ orderId }` (tienda) |
| `POST /auth/change-password` | — | Sin cambios (no cierra sesiones) |

Nada se quitó y ningún campo cambió de tipo.

---

## 11. Para probar (servidor de pruebas)

El catálogo vacío y el login fallido del servidor de pruebas eran por configuración del back (las cuentas de prueba no se habían creado). Una vez que el back corra el seed, vuelven las cuentas (`+59170000003` / `Jota12345!`, etc.).

Pruebas mínimas antes de dar por cerrado:

- [ ] Cambiar correo: pedir código → confirmar → la app sigue logueada con el token nuevo; en otro teléfono con la misma cuenta, la siguiente llamada lleva al login.
- [ ] Cambiar celular → cerrar sesión → entrar con el número nuevo.
- [ ] Contraseña incorrecta en «Cambiar correo» muestra el error **sin** cerrar la sesión.
- [ ] Olvidé mi contraseña con código: código bien, código mal (5 veces), código vencido.
- [ ] «Otro problema» con y sin fotos; ver la respuesta del admin en «Mis reclamos».
- [ ] Tienda: abrir chat desde una venta pagada sin conversación previa; el comprador la ve en su lista.
- [ ] Repartidor: pestaña Ganancias por día y por semana; rango vacío.
- [ ] Admin: buscar por `#JST-…`, por correo, por celular; abrir el detalle; ir a la disputa.
- [ ] Admin: bajar un producto (desaparece del catálogo y del carrito), restituirlo (activo o pausado según la tienda).
- [ ] `GET /config/share` con `enabled: false` → no aparece «Compartir».
