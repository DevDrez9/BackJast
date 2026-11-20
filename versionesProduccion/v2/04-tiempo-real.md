# 04 · Tiempo real (chat por Socket.IO)

El chat usa **Socket.IO** en el mismo host y puerto de la API. No aparece en Swagger.

## Conexión

```ts
import { io } from 'socket.io-client';

const socket = io(API_URL, { auth: { token: accessToken }, transports: ['websocket'] });
```

Al conectar, el servidor:

1. Valida el JWT (no acepta el `tempToken` de 2FA) y que la cuenta esté `ACTIVE`; si no, desconecta.
2. Une el socket a la sala personal del usuario.
3. Si el usuario es **dueño o encargado activo** de una tienda, lo une a la sala de la tienda: desde ahí recibe las conversaciones nuevas y los mensajes de todos los compradores, sin unirse conversación por conversación.

Si el dueño desactiva o quita a un encargado, el servidor cierra sus conexiones al instante; al reconectarse ya no entra a la sala de la tienda.

## Eventos

| Evento | Dirección | Payload | Quién lo recibe |
|---|---|---|---|
| `joinChat` | cliente → servidor | `{ chatSessionId }` | — (hay que unirse a la conversación para recibir sus `newMessage`) |
| `sendMessage` | cliente → servidor | `{ chatSessionId, content }` (máx. 2000 caracteres) | — |
| `newMessage` | servidor → cliente | `Message` | Todos los unidos a esa conversación (incluido quien lo envió) |
| `storeMessage` | servidor → cliente | `Message` | Sala de la tienda (dueño y encargados), por cada mensaje de un comprador |
| `newChatSession` | servidor → cliente | `ChatSession` (+ `autoReply`) | Sala de la tienda, cuando un comprador abre una conversación nueva |
| `error` | servidor → cliente | `string` | El que provocó el error |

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

## Ejemplo

```ts
socket.on('connect', () => socket.emit('joinChat', { chatSessionId }));
socket.on('newMessage', (msg) => appendMessage(msg));
socket.on('storeMessage', (msg) => refreshInbox(msg.chatSessionId));      // solo tienda
socket.on('newChatSession', (session) => addToInbox(session));           // solo tienda
socket.on('error', (text) => toast(text));
socket.on('disconnect', (reason) => {
  // "io server disconnect": token inválido, cuenta no activa, baneo por strikes
  // o encargado quitado → no reconectar; volver a cargar el perfil o ir al login
});

const send = (content) => socket.emit('sendMessage', { chatSessionId, content });
```

## Reglas

- **Límites:** 20 mensajes cada 10 s, 30 `joinChat` cada 10 s, 30 conexiones por minuto por IP.
- **Filtro de contenido:** enlaces, insultos o números de 8+ dígitos (también escritos en palabras o separados) se guardan ocultos como `[MENSAJE OCULTO: …]` con `flaggedByFilter: true` y suman un strike al remitente. Con **3 strikes la cuenta se banea** y se desconecta. Avisar al usuario que no comparta teléfonos ni enlaces.
- **Burbujas:** `msg.senderId === user.id` → propio.
- **Historial:** `GET /chat/sessions/:sessionId/messages` (ascendente); para mensajes anteriores, `before=<createdAt del más viejo>`.
- No hay eventos de «escribiendo», «leído» ni cambio de etapa: refrescar `GET /chat/sessions` y `GET /chat/sessions/counts` al recibir mensajes o al volver a la bandeja.
- Si el destinatario no está conectado, recibe una notificación in-app y un email.
- **Métricas:** cada respuesta de la tienda a un comprador que esperaba suma al encargado (o dueño) que respondió: mensajes, conversaciones atendidas y tiempo de respuesta (`GET /stores/staff/metrics`). Las respuestas automáticas no cuentan.
