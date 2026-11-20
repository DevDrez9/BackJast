# Chat (REST)

Sesiones y mensajes de chat (REST). El envío en tiempo real es por Socket.IO.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/chat/sessions`](#post-chat-sessions) | JWT (cualquier rol) | Abrir (o recuperar) el chat con el vendedor de un producto |
| `GET` | [`/chat/sessions`](#get-chat-sessions) | JWT (cualquier rol) | Listar mis conversaciones |
| `GET` | [`/chat/sessions/counts`](#get-chat-sessions-counts) | JWT (cualquier rol) | Contadores de conversaciones por etapa (badges de pestañas) |
| `GET` | [`/chat/sessions/{sessionId}/messages`](#get-chat-sessions-sessionid-messages) | JWT (cualquier rol) | Historial de mensajes de una conversación |

---

<a id="post-chat-sessions"></a>

## `POST /chat/sessions`

**Abrir (o recuperar) el chat con el vendedor de un producto**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Idempotente: hay una sola sesión por (comprador, vendedor, producto); si ya existe la devuelve (`isNew=false`). Si es nueva y la tienda tiene la respuesta automática activa, `autoReply` trae el mensaje automático con precio, stock, tallas/medidas y costo de envío estimado. La tienda recibe el evento WS `newChatSession`. Después, unirse por Socket.IO con `joinChat { chatSessionId: id }`.

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Producto sobre el que se consulta |

Ejemplo:

```json
{
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
}
```

### Respuesta `201`

Tipo: [ChatSessionEntity](esquemas.md#chatsessionentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "stage": "CONSULTA_NUEVA",
  "messageCount": 0,
  "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "orderId": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "assignedStaffId": null,
  "firstUnansweredAt": null
}
```

### Errores

- **400**: `Solo un comprador puede iniciar una consulta de chat` · `El vendedor ya no está disponible` · `No puedes iniciar un chat contigo mismo sobre tu propio producto` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Producto no encontrado`

---

<a id="get-chat-sessions"></a>

## `GET /chat/sessions`

**Listar mis conversaciones**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Ordenadas por actividad (updatedAt desc). Filtros opcionales: `role=buyer|seller` y `stage`. Los encargados de tienda (STORE_MANAGER) ven todas las conversaciones de su tienda con `role=seller`; `assignedStaff` indica quién la atiende. Pestañas del vendedor: CONSULTA_NUEVA = "Nuevo chat", POR_CONCRETAR = "En negociación" (automático al 5º mensaje), VENTA_CONCLUIDA = "Venta concretada" (automático al pagarse una orden). No hay evento WS de cambio de etapa: refrescar la lista.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `stage` | query | `CONSULTA_NUEVA` \| `POR_CONCRETAR` \| `VENTA_CONCLUIDA` \| `CERRADO_DISPUTA` | no | Filtra por etapa: CONSULTA_NUEVA (nuevo chat), POR_CONCRETAR (en negociación), VENTA_CONCLUIDA (venta concretada), CERRADO_DISPUTA |
| `role` | query | `buyer` \| `seller` | no | Solo sesiones donde participo como comprador ("buyer") o como vendedor ("seller"). Sin valor: ambas. |

### Respuesta `200`

Tipo: [ChatSessionListItemDto](esquemas.md#chatsessionlistitemdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "stage": "CONSULTA_NUEVA",
    "messageCount": 0,
    "buyerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "sellerId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "productId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "orderId": null,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "assignedStaffId": null,
    "firstUnansweredAt": null,
    "product": {
      "title": "Samsung Galaxy S23",
      "imageUrls": [
        "http://localhost:3003/uploads/products/uuid.webp"
      ]
    },
    "buyer": {
      "user": {}
    },
    "seller": {
      "storeName": "Tienda Don Pepe"
    }
  }
]
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="get-chat-sessions-counts"></a>

## `GET /chat/sessions/counts`

**Contadores de conversaciones por etapa (badges de pestañas)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Siempre devuelve las 4 etapas (0 si no hay).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `role` | query | `buyer` \| `seller` | no |  |

### Respuesta `200`

Tipo: [ChatSessionCountsDto](esquemas.md#chatsessioncountsdto)

```json
{
  "CONSULTA_NUEVA": 4,
  "POR_CONCRETAR": 2,
  "VENTA_CONCLUIDA": 7,
  "CERRADO_DISPUTA": 0
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="get-chat-sessions-sessionid-messages"></a>

## `GET /chat/sessions/{sessionId}/messages`

**Historial de mensajes de una conversación**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Devuelve hasta `limit` mensajes en orden cronológico ascendente (el último es el más reciente). Para cargar más antiguos, mandar `before` = createdAt del mensaje más viejo que ya tenés.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `sessionId` | ruta | string | sí |  |
| `limit` | query | number | no | Por defecto 50 |
| `before` | query | string | no | Trae mensajes anteriores a esta fecha (createdAt del mensaje más viejo cargado) |

### Respuesta `200`

Tipo: [MessageEntity](esquemas.md#messageentity)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "content": "Hola, ¿sigue disponible?",
    "flaggedByFilter": false,
    "createdAt": "2026-09-30T14:00:00.000Z",
    "chatSessionId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "senderId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "kind": "BUYER",
    "responseTimeSec": 95
  }
]
```

### Errores

- **400**: `No tienes acceso a esta sesión` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Sesión no encontrada`
