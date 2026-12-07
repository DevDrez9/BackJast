# Microservicio de lives: especificación

Fecha: 19-11-2026. Estado: el back ya está listo (módulo `src/lives`) y le falta el microservicio.

Este documento sirve para construir el microservicio de lives y conectarlo con el back y la app sin tocar el back. Todo lo que el back espera del microservicio (rutas, firmas, eventos y formatos) está descrito aquí. Si el microservicio cumple este contrato, los lives funcionan.

---

## 1. Quién hace qué

| Pieza | Responsable de | No hace |
|---|---|---|
| **Back (monolito)** | Quién es cada usuario y cada tienda. Crear y programar lives, su catálogo y el precio de live. **Stock** y **compras** (checkout normal con retención). **Monedas** (recarga con QR) y **regalos** (descuento de monedas y reparto en Bs). Pago semanal de regalos a las tiendas. Recomendaciones. Tokens para la app. Moderación del admin. | Video. Chat en tiempo real. Contar likes o espectadores. |
| **Microservicio de lives** | Sala de video (ingesta de la tienda y reproducción para los espectadores). WebSocket del live: comentarios, likes, espectadores, presencia y animaciones de regalos. Filtro de comentarios. Silenciar o expulsar. Estadísticas. Grabación (opcional). | Dinero, stock y usuarios. **Nunca** descuenta monedas ni crea órdenes. |
| **App** | Muestra el video y el chat, y compra y regala **llamando al back**. Se conecta al microservicio con el token que le da el back. | Hablar con el microservicio sin token. |

La regla de oro es que **todo lo que mueve plata o stock pasa por el back**. El microservicio solo transmite, cuenta y reenvía eventos.

---

## 2. Arquitectura

```
                ┌──────────────── App (tienda / comprador) ────────────────┐
                │                                                          │
        REST (JWT de la app)                                 WebSocket + video (token del live)
                │                                                          │
                ▼                                                          ▼
   ┌─────────────────────────┐   HTTP firmado (HMAC)    ┌──────────────────────────────┐
   │  Back (NestJS)          │ ───────────────────────▶ │  Microservicio de lives      │
   │  src/lives              │   /v1/rooms, /events…    │  API + Socket.io + media     │
   │  Postgres, Redis        │ ◀─────────────────────── │  Redis (pub/sub, contadores) │
   └─────────────────────────┘ POST /internal/lives/... │  Servidor de medios (SFU)    │
                                (HMAC)                  └──────────────────────────────┘
```

### Stack recomendado

- **Medios: LiveKit** (SFU WebRTC, open source, autoalojado o LiveKit Cloud).
  - La tienda transmite desde el celular por WebRTC (SDK de LiveKit) o por **WHIP / RTMP** (OBS).
  - Los espectadores ven por WebRTC, con 1 a 2 s de latencia. Esto importa en el live shopping: «¡quedan 3!».
  - **HLS** (egress de LiveKit) es el respaldo para redes malas y la grabación.
  - Alternativa más barata y con más latencia (5 a 10 s): **MediaMTX / SRS** (RTMP in → HLS/LL-HLS out).
- **API y WebSocket:** Node 20 + NestJS (el mismo stack del back) con **Socket.io** y el adaptador de Redis para escalar a varias instancias.
- **Redis:** contadores (likes, espectadores), pub/sub entre instancias, rate limit y silenciados.
- **Base propia (opcional):** Postgres o Mongo para el historial de comentarios (moderación y reportes). El back **no** guarda comentarios.

---

## 3. Seguridad

### 3.1 Servicio ↔ servicio (en los dos sentidos)

Cada petición HTTP entre el back y el microservicio lleva estas cabeceras:

```
X-Lives-Timestamp: 1795123456          (segundos Unix)
X-Lives-Signature: <hex>               HMAC-SHA256(LIVES_SERVICE_SECRET, "<timestamp>.<cuerpo crudo>")
Content-Type: application/json
```

Reglas:

- En un GET el cuerpo es la cadena vacía.
- Se rechaza la petición con **401** si:
  - falta alguna cabecera;
  - la firma no coincide (compararla en tiempo constante);
  - el reloj difiere más de **300 s** (`LIVES_SIGNATURE_TOLERANCE_SEC`).
- La firma se calcula sobre el **cuerpo crudo**, no sobre el JSON reparseado.

La implementación de referencia está en `src/lives/lives-security.util.ts` (`signLivesBody` / `verifyLivesSignature`).

### 3.2 App → microservicio (token del live)

El back emite un **JWT HS256** firmado con `LIVES_TOKEN_SECRET`. El microservicio lo **verifica** y no consulta usuarios.

```jsonc
{
  "sub": "uuid-del-usuario | null",   // null = invitado: solo mira
  "liveId": "uuid",
  "roomId": "room_…",                  // el que devolvió POST /v1/rooms
  "role": "PUBLISHER | VIEWER",        // PUBLISHER = la tienda dueña del live
  "name": "Daniela R.",                // nombre visible en el chat (tienda: storeName)
  "avatarUrl": "https://… | null",
  "canInteract": true,                 // false = invitado o cuenta suspendida: no comenta, no da like
  "sellerId": "uuid",
  "iss": "back-market",
  "aud": "lives",
  "iat": 1795120000,
  "exp": 1795127200                    // VIEWER 2 h, PUBLISHER 4 h
}
```

El microservicio debe:

- verificar la firma, `aud = "lives"`, `iss = "back-market"` y `exp`;
- verificar que `roomId` sea una sala abierta y que el `liveId` coincida.

Si el token vence, la app pide otro a `POST /lives/:id/join` (o `/start`, la tienda) y reconecta.

---

## 4. API que expone el microservicio (la llama el back)

Base: `LIVES_SERVICE_URL` (red interna, sin exponer a internet). Todas las rutas van firmadas (§3.1) y responden JSON.

### 4.1 `POST /v1/rooms`: crear (o devolver) la sala

Es **idempotente por `liveId`**: la tienda puede reintentar `start` y debe recibir la misma sala.

```jsonc
// request
{ "liveId": "uuid", "sellerId": "uuid", "title": "Nueva colección de invierno" }
// 200
{
  "roomId": "room_8f2c…",
  "playbackUrl": "https://lives.jota.bo/hls/room_8f2c/index.m3u8",  // o null si solo WebRTC
  "ingestUrl": "https://lives.jota.bo/whip/room_8f2c",               // WHIP / RTMP para la tienda
  "streamKey": "sk_…"                                                // o null si la ingesta va con el token
}
```

### 4.2 `POST /v1/rooms/:roomId/end`: cerrar la sala

```jsonc
{ "reason": "SELLER | ADMIN" }   // → 200 { "ok": true }
```

Corta la ingesta, envía `live.ended` a los sockets, desconecta a todos y después manda al back el evento `stream.ended` (§6), con las estadísticas finales.

### 4.3 `POST /v1/rooms/:roomId/events`: el back avisa algo a la sala

El microservicio **reenvía** `payload` a todos los sockets de la sala con el nombre `event`. No lo interpreta, salvo en `live.ending`, cuando cierra el chat.

```jsonc
{ "event": "gift.sent", "payload": { … }, "at": "2026-11-25T23:05:00.000Z" }
// → 200 { "ok": true }
```

| `event` | Cuándo lo manda el back | `payload` |
|---|---|---|
| `gift.sent` | Alguien envió un regalo (las monedas ya se descontaron) | `{ liveId, giftId, giftTypeId, name, imageUrl, animationUrl, quantity, coinsTotal, sender: { userId, displayName, avatarUrl } }` |
| `product.pinned` | La tienda fijó un producto en pantalla | `{ liveId, product: { productId, title, imageUrl, price, livePrice, currentPrice, stockAvailable, purchasable, sizes } }` |
| `product.unpinned` | La tienda quitó el fijado | `{ liveId, product: null }` |
| `catalog.updated` | La tienda cambió el catálogo o los precios | `{ liveId, products: [ …mismo formato que product… ] }` |
| `product.stock` | Se reservó stock en una compra del live | `{ liveId, productId, stockAvailable }` |
| `order.purchased` | Se compró desde el live (para el aviso «¡Alguien compró…!») | `{ liveId, productId, title, quantity }` (sin datos del comprador) |
| `live.ending` | La tienda o el admin terminó el live | `{ liveId, reason }` |

Si el microservicio no responde, el back **sigue igual**: el regalo y la compra quedan hechos y solo se pierde la animación. El back registra el error en su log.

### 4.4 `POST /v1/rooms/:roomId/moderation`: silenciar o expulsar

```jsonc
{ "userId": "uuid", "action": "MUTE | UNMUTE | KICK" }   // → 200 { "ok": true }
```

- `MUTE`: el usuario sigue mirando pero sus comentarios y likes se rechazan (`moderation.muted` a ese socket).
- `KICK`: se desconecta y no puede volver a esa sala; los tokens nuevos para esa sala se rechazan mientras esté abierta.

### 4.5 `GET /v1/health`

Devuelve `{ status: "ok" }`. Es para el balanceador. No va firmado.

---

## 5. WebSocket: app ↔ microservicio

URL: `LIVES_PUBLIC_WS_URL` (el back la devuelve como `wsUrl` en `join` y `start`). Usa Socket.io con transporte `websocket`.

```js
const socket = io(wsUrl, { transports: ['websocket'], auth: { token } });
// el servidor mete al socket en la sala del token (roomId); no hay "join" manual
```

Si el token es inválido o venció, el servidor responde `connect_error` con `{ code: 'TOKEN_INVALID' | 'TOKEN_EXPIRED' | 'ROOM_CLOSED' | 'KICKED' }`.

### 5.1 Del cliente al servidor

| Evento | Datos | Reglas |
|---|---|---|
| `comment.send` | `{ text, clientId }` | Exige `canInteract`. De 1 a 200 caracteres. Máximo 1 cada 2 s y 20 por minuto por usuario. Pasa por el **filtro** (§5.3). El servidor responde con un ack `{ ok, id? , error? }`. |
| `like.send` | `{ count }` (1 a 20) | Exige `canInteract`. El servidor agrupa: suma en Redis y emite `like.burst` como máximo una vez por segundo por sala. Tope de 30 likes por segundo por usuario. |
| `presence.ping` | `{}` | Cada 30 s. Sin ping en 75 s el socket deja de contar como espectador. |
| `comment.report` | `{ commentId, reason }` | Marca el comentario y manda `comment.flagged` al back (§6). |
| (tienda) `comment.pin` | `{ commentId }` | Solo PUBLISHER. Fija un comentario arriba (`comment.pinned`). |
| (tienda) `comment.delete` | `{ commentId }` | Solo PUBLISHER. Borra un comentario (`comment.deleted`). |

### 5.2 Del servidor al cliente

| Evento | Datos |
|---|---|
| `live.state` | Al conectar: `{ liveId, status, viewerCount, likesCount, pinnedComment, lastComments: [≤50] }` |
| `comment.new` | `{ id, liveId, user: { userId, name, avatarUrl, isSeller }, text, at }` |
| `comment.deleted` / `comment.pinned` | `{ id }` / `{ comment }` |
| `like.burst` | `{ liveId, delta, likesCount }` |
| `viewers.update` | `{ liveId, viewerCount }` (cada 5 s, solo si cambió) |
| `gift.sent`, `product.pinned`, `product.unpinned`, `catalog.updated`, `product.stock`, `order.purchased` | Reenviados desde el back, tal cual (§4.3) |
| `moderation.muted` / `moderation.kicked` | `{ liveId }` (solo al afectado) |
| `live.ended` | `{ liveId, reason }`. Después, desconexión. |
| `error` | `{ code, message }`. Códigos: `RATE_LIMITED`, `MUTED`, `FILTERED`, `NOT_ALLOWED` |

### 5.3 Filtro de comentarios (mismo criterio que el chat de ventas)

Se rechaza un comentario (`error FILTERED`; el comentario no se publica) si contiene:

- teléfonos: 7 o más dígitos seguidos o separados por espacios, guiones o puntos, `+591…`;
- correos;
- enlaces (`http`, `www.`, `.com`, `wa.me`, `t.me`, `bit.ly`…);
- pedidos de pago fuera de la plataforma («transferencia», «depósito», «QR aparte», «yape», «tigo money»);
- groserías de la lista que mantiene el equipo (en un archivo o en Redis, editable).

Así las ventas no se hacen por fuera y el comprador queda protegido por la retención del pago. La lógica de referencia en el back es `src/common/utils/content-filter.util.ts`. Hay que **replicar los mismos patrones**.

### 5.4 Escala

- La lista de espectadores y los contadores viven en Redis: `live:{roomId}:viewers` (set con TTL por ping), `live:{roomId}:likes` y `live:{roomId}:comments`.
- Socket.io con `@socket.io/redis-adapter` permite varias instancias detrás del balanceador con sticky sessions.
- No se mandan los likes uno por uno: van agrupados en `like.burst`.

---

## 6. Eventos del microservicio al back (webhook)

`POST {BACK_URL}/internal/lives/events`, firmado (§3.1). El back responde 200 `{ ok: true }` o `{ ok: true, duplicate: true }`.

- Cada evento tiene un `id` único. El back deduplica 24 h, así que **reintentar es seguro**.
- Ante un 5xx o un timeout, reintentar con backoff de 1 s, 5 s, 30 s, 2 min y 10 min.
- Un 401 indica que el secreto o el reloj están mal: no reintentar y alertar.

```jsonc
{
  "id": "evt_01JD…",                 // único
  "type": "stream.started | stream.ended | live.stats | recording.ready | comment.flagged",
  "liveId": "uuid",
  "roomId": "room_…",
  "occurredAt": "2026-11-25T23:05:00.000Z",
  "data": { … }
}
```

| `type` | Cuándo | `data` | Qué hace el back |
|---|---|---|---|
| `stream.started` | Llega el primer video de la tienda | `{ playbackUrl? }` | Si el live seguía SCHEDULED, lo pasa a LIVE. Guarda `playbackUrl`. |
| `live.stats` | Cada 15 s mientras está en vivo | `{ viewerCount, peakViewers, totalViewers, likesCount, commentsCount }` | Actualiza los contadores. Los acumulados solo suben, así que un evento atrasado no los baja. `GET /lives` usa `viewerCount * 10 + likesCount` para ordenar los lives en vivo. |
| `stream.ended` | La tienda dejó de transmitir más de **120 s** (corte de señal), o se cerró la sala | `{ reason, viewerCount, peakViewers, totalViewers, likesCount, commentsCount }` | Pasa el live a ENDED, quita el producto fijado y guarda las estadísticas finales. |
| `recording.ready` | La grabación (HLS/MP4) quedó lista | `{ replayUrl }` | Guarda `replayUrl`: la app muestra «Ver repetición» en los lives terminados. |
| `comment.flagged` | Un comentario fue reportado o el filtro detectó algo grave | `{ commentId, userId, text, reason }` | Lo registra en el log. Fase 2: tickets de moderación. |

Si la tienda pierde señal menos de 120 s, el microservicio **no** termina el live: espera la reconexión, y la app reconecta pidiendo un token nuevo con `POST /lives/:id/start`.

### 6.1 Consulta opcional: `GET {BACK_URL}/internal/lives/:liveId/viewers/:userId`

Va firmada, con el cuerpo vacío. Devuelve `{ liveStatus, canInteract }`. Sirve para revalidar a un usuario en tiempo real (por ejemplo, si lo suspendieron después de emitir su token). Es opcional: con el token alcanza en la mayoría de los casos.

---

## 7. Flujos completos

### 7.1 La tienda programa y empieza un live

1. La app de la tienda llama a `POST /lives` (back), con título, portada, tags, fecha y productos.
2. Después llama a `PUT /lives/:id/products` (back) para el catálogo y los precios de live, que deben ser menores al precio normal.
3. Para empezar, llama a `POST /lives/:id/start` (back):
   1. El back llama a `POST /v1/rooms` (microservicio) y recibe `roomId`, `ingestUrl` y `streamKey`.
   2. El back pasa el live a LIVE y genera el token PUBLISHER.
   3. Responde `{ live, publish: { ingestUrl, streamKey, wsUrl, token, tokenExpiresAt } }`.
4. La app transmite a `ingestUrl` y se conecta al socket con el token.
5. El microservicio manda `stream.started` y, cada 15 s, `live.stats` al back.

### 7.2 El comprador entra a un live

1. La app llama a `GET /lives` o a `GET /lives/recommended?interests=…` (back).
2. Con un live elegido, llama a `GET /lives/:id` (back) para el detalle y el catálogo con `currentPrice` y `stockAvailable`.
3. Después llama a `POST /lives/:id/join` (back) y recibe `{ playbackUrl, wsUrl, token, canInteract }`.
4. Reproduce el video y se conecta al socket. Comentarios y likes van al microservicio.

### 7.3 Regalo (monedas prepagadas)

1. Para recargar, la app llama a `POST /coins/purchase { packageId }` (back) y recibe el QR. Cuando el QR se paga, el webhook de la pasarela llega al back, que acredita las monedas y manda `coins.credited` por el socket **del back**.
2. Para regalar, la app llama a `POST /lives/:id/gifts { giftTypeId, quantity, clientRequestId }` (back). El back:
   - descuenta las monedas de forma atómica (no deja el saldo negativo);
   - crea el `LiveGift` con el reparto en Bs congelado: monedas × valor de la moneda, menos el % de la plataforma;
   - llama a `POST /v1/rooms/:roomId/events` con el evento `gift.sent` (microservicio), que lo reenvía a todos los sockets para mostrar la animación;
   - responde `{ balance }` a la app.
3. El lunes a las 09:00 el back paga a cada tienda lo de sus regalos de hace más de 72 h, si suman al menos 20 Bs (`giftpayout-<id>`).

### 7.4 Compra dentro del live

1. La app llama a `POST /orders { productId, quantity, size?, addressId, deliveryType, liveId }` (back), con el checkout normal:
   - el stock es el **mismo stock del producto** y se reserva igual que en cualquier compra;
   - el precio de live se aplica solo si el live está EN VIVO y si es menor que el precio normal o de oferta;
   - si la tienda no puede vender (sin suscripción), responde el mismo error de siempre.
2. El back manda al microservicio los eventos `product.stock` y `order.purchased`, y todos ven el stock nuevo.
3. El pago (QR), la retención, la entrega y la liberación del pago siguen igual que en una compra normal. La orden queda con `liveId`, para los reportes de la tienda.

### 7.5 Fin del live

- **Por la tienda o el admin:** la app llama a `POST /lives/:id/end` (back). El back pasa el live a ENDED y avisa a la sala con `live.ending`. Después llama a `POST /v1/rooms/:roomId/end`. El microservicio responde a los sockets con `live.ended`, cierra la sala y manda `stream.ended` con las estadísticas. Por último, si hay grabación, manda `recording.ready`.
- **Por corte de señal:** si la tienda no vuelve en más de 120 s, el microservicio manda `stream.ended` y el back cierra el live.

---

## 8. Endpoints del back (referencia para la app)

| Método y ruta | Quién | Para qué |
|---|---|---|
| `GET /lives?status=LIVE\|SCHEDULED\|ENDED&q=&categoryId=&sellerId=` | Público | Listados (en vivo, próximos, repeticiones) |
| `GET /lives/recommended?interests=a,b,c` | Público (personaliza si hay token) | Lives parecidos a lo que busca |
| `GET /lives/:id` | Público | Detalle y catálogo (`currentPrice`, `stockAvailable`, `pinned`) |
| `POST /lives/:id/join` | Público (con token puede comentar) | Token VIEWER, `wsUrl` y `playbackUrl` |
| `GET /lives/gifts` | Público | Regalos (monedas, imagen, animación) y valor de la moneda |
| `POST /lives/:id/gifts` | Usuario | Enviar un regalo |
| `GET /coins/packages` · `GET /coins/wallet` · `GET /coins/history` · `POST /coins/purchase` | Usuario | Monedas |
| `POST /lives` · `PATCH /lives/:id` · `PUT /lives/:id/products` · `POST /lives/:id/pin` | Tienda | Armar el live |
| `POST /lives/:id/start` · `POST /lives/:id/end` · `POST /lives/:id/moderation` | Tienda | Transmitir, terminar y moderar |
| `GET /lives/me` · `GET /lives/me/earnings` · `GET /lives/:id/gifts/summary` | Tienda | Mis lives y ganancias de regalos |
| `GET/POST/PATCH/DELETE /admin/lives/gifts` | Admin | Regalos: precio en monedas, imagen y % de la plataforma |
| `GET/POST/PATCH/DELETE /admin/lives/coin-packages` · `PUT /admin/lives/coin-value` · `POST /admin/lives/coins/adjust` | Admin | Monedas |
| `GET /admin/lives` · `POST /admin/lives/:id/end` | Admin | Moderación |
| `GET /admin/lives/gift-payouts` · `POST …/run` · `POST …/:id/retry` | Admin | Pagos de regalos |
| `POST /orders` con `liveId` | Comprador | Comprar desde el live |

Eventos del **socket del back** (no del microservicio) para la app:

- `coins.credited` y `coins.updated` (saldo);
- `payment.confirmed` (QR de monedas);
- para la tienda: `live.gift` (con `sellerAmount`), `live.started` y `live.ended`.

---

## 9. Variables

**Back** (`.env`):

```
LIVES_SERVICE_URL=http://lives:4000          # red interna
LIVES_SERVICE_SECRET=<64 hex, igual en ambos>
LIVES_TOKEN_SECRET=<64 hex, igual en ambos>
LIVES_PUBLIC_WS_URL=wss://lives.jota.bo
LIVE_COIN_VALUE_BS=0.10
GIFT_PAYOUT_HOLD_HOURS=72
GIFT_PAYOUT_MIN_BS=20
```

**Microservicio:**

```
PORT=4000
BACK_URL=http://back:3000                    # para POST /internal/lives/events
LIVES_SERVICE_SECRET=…                       # el mismo del back
LIVES_TOKEN_SECRET=…                         # el mismo del back
REDIS_URL=redis://…
LIVEKIT_URL=wss://media.jota.bo  LIVEKIT_API_KEY=…  LIVEKIT_API_SECRET=…
RECONNECT_GRACE_SEC=120
STATS_INTERVAL_SEC=15
RECORDING_ENABLED=true  RECORDING_BUCKET=…   # opcional (S3/R2)
```

**Despliegue sugerido** (docker compose en el mismo servidor al inicio):

- `lives-api`: Nest, Socket.io y webhooks;
- `livekit`: medios, con los puertos UDP 50000 a 60000 abiertos y TURN para redes móviles;
- `redis`, que puede ser el mismo del back con otro prefijo de claves.

Para crecer, LiveKit Cloud o un servidor de medios aparte, más varias instancias de `lives-api` detrás del balanceador con sticky sessions.

---

## 10. Checklist de contrato (pruebas del microservicio)

- [ ] Rechaza con 401 una firma mala o vieja (más de 300 s) y acepta la firma del back (vector de prueba: `signLivesBody` del back).
- [ ] `POST /v1/rooms` dos veces con el mismo `liveId` devuelve la misma sala.
- [ ] Un token vencido, de otra sala o con otra audiencia no conecta. Un invitado (`canInteract: false`) no comenta ni da like.
- [ ] El filtro bloquea teléfonos, correos, enlaces y pagos por fuera.
- [ ] El rate limit funciona: 1 comentario cada 2 s y 30 likes por segundo por usuario.
- [ ] `POST /v1/rooms/:id/events` reenvía el `payload` tal cual, con el mismo nombre de evento.
- [ ] Manda `live.stats` cada 15 s y `stream.ended` con un corte de más de 120 s, pero no con uno menor.
- [ ] Reintenta los webhooks con el mismo `id` cuando hay un 5xx (el back deduplica).
- [ ] `KICK` impide volver a entrar a esa sala y `MUTE` rechaza comentarios y likes.
- [ ] Al cerrar la sala desconecta a todos con `live.ended`.

---

## 11. Fuera de alcance (fase 2)

- Coanfitrión o invitado al live: LiveKit lo soporta con un segundo PUBLISHER.
- Subastas o «el primero que comente se lo lleva».
- Ranking público de regaladores en pantalla: hoy solo lo ve la tienda (`/lives/:id/gifts/summary`).
- Tickets de moderación a partir de `comment.flagged`.
- Avisar a los seguidores cuando una tienda empieza un live: no existe un modelo de «seguir tienda». Por ahora se ve en `GET /lives?status=SCHEDULED` y en las recomendaciones.
