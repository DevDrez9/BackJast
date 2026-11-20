# 04 · Tiempo real (Socket.IO)

El chat, los avisos de pago y envío y el **rastreo del repartidor** usan **Socket.IO** en el mismo host y puerto de la API. No aparecen en Swagger.

## Conexión

```ts
import { io } from 'socket.io-client';

const socket = io(API_URL, { auth: { token: accessToken }, transports: ['websocket'] });
```

Al conectar, el servidor:

1. Valida el JWT (no acepta el `tempToken` de 2FA) y que la cuenta esté `ACTIVE`. Si no, desconecta.
2. Une el socket a la sala personal del usuario.
3. Si el usuario es **dueño o encargado activo** de una tienda, lo une a la sala de la tienda. Desde ahí recibe las conversaciones nuevas, los mensajes de todos los compradores y los avisos de recojo, sin unirse conversación por conversación.

Si el dueño desactiva o quita a un encargado, el servidor cierra sus conexiones al instante. Al reconectarse, el encargado ya no entra a la sala de la tienda.

## Eventos

### Chat, pagos y envíos

| Evento | Dirección | Payload | Quién lo recibe |
|---|---|---|---|
| `joinChat` | cliente → servidor | `{ chatSessionId }` | — (hay que unirse a la conversación para recibir sus `newMessage`) |
| `sendMessage` | cliente → servidor | `{ chatSessionId, content }` (máx. 2000 caracteres) | — |
| `newMessage` | servidor → cliente | `Message` | Todos los unidos a esa conversación (incluido quien lo envió) |
| `storeMessage` | servidor → cliente | `Message` | Sala de la tienda (dueño y encargados), por cada mensaje de un comprador |
| `newChatSession` | servidor → cliente | `ChatSession` (+ `autoReply`) | Sala de la tienda, cuando un comprador abre una conversación nueva |
| `inboxMessage` | servidor → cliente | `Message` | El comprador, por cada mensaje de la tienda (aunque no esté unido a la conversación): actualizar la bandeja y el badge |
| `paymentConfirmed` | servidor → cliente | `{ paymentIntentId, purpose, status, paidAt, orderIds }` | El dueño del QR cuando se confirma el pago, incluso un pago tardío recuperado. En una compra es el comprador; en un destacado o una **suscripción** (`purpose: 'SUBSCRIPTION'`), la tienda |
| `newPaidOrder` | servidor → cliente | igual que `paymentConfirmed` | Sala de cada tienda con órdenes en ese pago |
| `shipmentUpdated` | servidor → cliente | `{ shipmentId, paymentIntentId, status, orders: [{ id, deliveryStatus }], orderIds, updatedAt }` | Comprador y tiendas del envío, en cada cambio de estado: listo, asignado, recogido, **recibido en depósito**, **cargado**, **despachado al transporte**, en camino, entregado, fallido… |
| `error` | servidor → cliente | `string` | El que provocó el error |

### Rastreo del repartidor (nuevo en v4)

| Evento | Dirección | Payload | Quién |
|---|---|---|---|
| `riderLocation` | repartidor → servidor | `{ lat, lng, accuracy?, heading?, speed?, ts? }` (`ts` en epoch ms) | Repartidor con una ruta activa, cada 5–10 s. Ack: `{ ok: true, accepted }` · `{ ok: true, throttled: true }` (más de 1 cada 2 s) · `{ ok: false, error }` |
| `trackShipment` | cliente → servidor | `{ shipmentId }` | Comprador, tienda del envío o admin. Ack: `{ ok: true }` o `{ ok: false, error }` |
| `untrackShipment` | cliente → servidor | `{ shipmentId }` | Al salir de la pantalla de seguimiento |
| `trackingSnapshot` | servidor → cliente | igual que `GET /shipments/:id/tracking` | Quien llamó a `trackShipment`, enseguida |
| `riderLocationUpdated` | servidor → cliente | `{ runId, stopId, lat, lng, heading, speed, ts, distanceM, etaSeconds, type, shipmentId? }` | `type: 'PICKUP'`: la tienda cuya parada de recojo es la siguiente. `type: 'DROPOFF'`: el comprador y la sala `trackShipment` cuando su entrega es la siguiente y el envío está `IN_TRANSIT`. Máx. 1 cada 5 s |
| `deliveryProgress` | servidor → cliente | `{ shipmentId, runId, stopsAway, etaAt }` | El comprador, cada vez que la ruta avanza («faltan N paradas») |
| `riderNear` | servidor → cliente | comprador: `{ shipmentId, runId, etaSeconds }` · tienda: `{ runId, stopId, etaSeconds }` | Una vez por parada, cuando el repartidor está a ≤ 500 m o a ≤ 5 min |
| `riderArrived` | servidor → cliente | comprador: `{ shipmentId, runId }` · tienda: `{ runId, stopId }` | Una vez por parada, a ≤ 100 m o con el botón «Llegué» |

- La posición en vivo solo se comparte con una **ruta activa**, y a cada uno solo cuando es su turno (la siguiente parada). El admin la ve siempre (`GET /admin/delivery/map`).
- La última posición vive 2 min: si no llegan puntos, el repartidor figura desconectado.
- Sin señal, el repartidor manda lo acumulado por REST al volver: `POST /delivery/location { points: [...] }` (hasta 100 puntos). Los puntos viejos (más de 10 min), repetidos o con saltos imposibles se descartan.
- `riderNear`, `riderArrived` y los avisos «Repartidor en camino», «Tu pedido está en el depósito», «Tu pedido llegó a tu ciudad» y «Tu pedido salió a reparto» también llegan como notificación in-app (`type: 'DELIVERY'`) y por push si FCM está configurado.
- Respaldo sin socket: `GET /shipments/:id/tracking` cada 15–30 s.

`Message`:

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "content": "Hola, ¿tienen talla M?",
  "kind": "BUYER",
  "flaggedByFilter": false,
  "responseTimeSec": null,
  "createdAt": "2026-10-02T15:00:00.000Z",
  "chatSessionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "senderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

`kind`: `BUYER`, `SELLER` (dueño), `STAFF` (encargado), `AUTO_REPLY` (respuesta automática, `senderId: null`), `SYSTEM`.

Mensajes de `error`:

- `No autenticado`
- `No tienes acceso a este chat`
- `Demasiadas solicitudes, espera un momento`
- `Estás enviando mensajes demasiado rápido, espera un momento`
- `Tu cuenta no está activa. No puedes enviar mensajes.`
- `Tu cuenta ha sido suspendida por infracciones repetidas.` (el servidor desconecta)

## Ejemplos

```ts
// Chat, pagos y envíos
socket.on('connect', () => socket.emit('joinChat', { chatSessionId }));
socket.on('newMessage', (msg) => appendMessage(msg));
socket.on('storeMessage', (msg) => refreshInbox(msg.chatSessionId));      // solo tienda
socket.on('newChatSession', (session) => addToInbox(session));           // solo tienda
socket.on('inboxMessage', (msg) => refreshInbox(msg.chatSessionId));      // solo comprador
socket.on('paymentConfirmed', (p) => goToSuccess(p.paymentIntentId));     // en vez del polling del pago
socket.on('shipmentUpdated', (s) => refreshTracking(s.shipmentId));
socket.on('error', (text) => toast(text));
socket.on('disconnect', (reason) => {
  // "io server disconnect": token inválido, cuenta no activa, baneo por strikes
  // o encargado quitado → no reconectar; volver a cargar el perfil o ir al login
});

const send = (content) => socket.emit('sendMessage', { chatSessionId, content });
```

```ts
// Seguimiento del comprador
socket.emit('trackShipment', { shipmentId }, (ack) => { if (!ack.ok) showError(ack.error); });
socket.on('trackingSnapshot', (t) => renderTracking(t));                 // estado, timeline, run, live
socket.on('riderLocationUpdated', (p) => moveMarker(p.lat, p.lng, p.heading));
socket.on('deliveryProgress', (p) => setStopsAway(p.stopsAway, p.etaAt));
socket.on('riderNear', () => banner('Tu repartidor está cerca'));
socket.on('riderArrived', () => banner('Tu repartidor llegó'));
// al salir de la pantalla
socket.emit('untrackShipment', { shipmentId });
```

```ts
// App del repartidor (con una ruta activa)
const watch = navigator.geolocation.watchPosition((pos) => {
  const point = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy,
                  heading: pos.coords.heading ?? undefined, speed: pos.coords.speed ?? undefined, ts: pos.timestamp };
  if (socket.connected) socket.emit('riderLocation', point);
  else pending.push(point);                                             // enviar luego con POST /delivery/location
}, undefined, { enableHighAccuracy: true });
```

## Reglas

- **Límites:** 20 mensajes cada 10 s, 30 `joinChat` cada 10 s, 30 conexiones por minuto por IP, 1 `riderLocation` cada 2 s.
- **Filtro de contenido:** enlaces, insultos o números de 8+ dígitos (también escritos en palabras o separados) se guardan ocultos como `[MENSAJE OCULTO: …]` con `flaggedByFilter: true` y suman un strike al remitente. Con **3 strikes la cuenta se banea** y se desconecta. Avisar al usuario que no comparta teléfonos ni enlaces.
- **Burbujas:** `msg.senderId === user.id` → propio.
- **Historial:** `GET /chat/sessions/:sessionId/messages` (ascendente); para mensajes anteriores, `before=<createdAt del más viejo>`.
- **No leídos:** cada conversación de `GET /chat/sessions` trae `unreadCount` y `lastMessage`; el total para el badge está en `GET /chat/unread-count`. Al abrir una conversación llamar a `POST /chat/sessions/:id/read` (la tienda comparte la marca entre dueño y encargados). Enviar un mensaje también marca como leído.
- No hay eventos de «escribiendo» ni de cambio de etapa: refrescar `GET /chat/sessions` y `GET /chat/sessions/counts` al recibir mensajes o al volver a la bandeja.
- **Socket caído:** `POST /chat/sessions/:id/messages { content }` envía el mismo mensaje por REST (mismo filtro, mismos eventos para los demás). Los avisos de pago, envío y rastreo son best-effort: si no hay socket, seguir con polling de `GET /payment-intents/:id`, `GET /orders/:id` o `GET /shipments/:id/tracking`.
- Si el destinatario no está conectado, recibe una notificación in-app, un email y, si tiene dispositivos registrados y FCM está configurado, un push.
- **Métricas:** cada respuesta de la tienda a un comprador que esperaba suma al encargado (o dueño) que respondió: mensajes, conversaciones atendidas y tiempo de respuesta (`GET /stores/staff/metrics`). Las respuestas automáticas no cuentan.
