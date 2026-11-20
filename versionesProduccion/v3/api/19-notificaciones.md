# Notificaciones

Notificaciones in-app (polling).

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/notifications`](#get-notifications) | JWT (cualquier rol) | Mis notificaciones NO leídas (paginado) |
| `GET` | [`/notifications/history`](#get-notifications-history) | JWT (cualquier rol) | Historial completo de notificaciones (leídas y no leídas) |
| `PATCH` | [`/notifications/read-all`](#patch-notifications-read-all) | JWT (cualquier rol) | Marcar todas como leídas |
| `PATCH` | [`/notifications/{id}/read`](#patch-notifications-id-read) | JWT (cualquier rol) | Marcar una notificación como leída |

---

<a id="get-notifications"></a>

## `GET /notifications`

**Mis notificaciones NO leídas (paginado)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Usar `total` para el badge. No hay push ni WebSocket de notificaciones: hacer polling (p. ej. cada 30–60 s).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `page` | query | integer | no | Mínimo 1 |
| `limit` | query | integer | no | 1–50 (por defecto 20) |

### Respuesta `200`

Tipo: [NotificationPageDto](esquemas.md#notificationpagedto)

```json
{
  "items": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Pago exitoso",
      "message": "Tu pago para el pedido ... ha sido confirmado.",
      "isRead": false,
      "type": "ORDER",
      "link": "/orders/3f1c2a9e-...",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 3
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="get-notifications-history"></a>

## `GET /notifications/history`

**Historial completo de notificaciones (leídas y no leídas)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `page` | query | integer | no | Mínimo 1 |
| `limit` | query | integer | no | 1–50 (por defecto 20) |

### Respuesta `200`

Tipo: [NotificationPageDto](esquemas.md#notificationpagedto)

```json
{
  "items": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "title": "Pago exitoso",
      "message": "Tu pago para el pedido ... ha sido confirmado.",
      "isRead": false,
      "type": "ORDER",
      "link": "/orders/3f1c2a9e-...",
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z"
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 3
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="patch-notifications-read-all"></a>

## `PATCH /notifications/read-all`

**Marcar todas como leídas**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Respuesta `200`

Tipo: [BatchCountDto](esquemas.md#batchcountdto)

```json
{
  "count": 3
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="patch-notifications-id-read"></a>

## `PATCH /notifications/{id}/read`

**Marcar una notificación como leída**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Respuesta `200`

Tipo: [NotificationEntity](esquemas.md#notificationentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "userId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "title": "Pago exitoso",
  "message": "Tu pago para el pedido ... ha sido confirmado.",
  "isRead": false,
  "type": "ORDER",
  "link": "/orders/3f1c2a9e-...",
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Notificación no encontrada`
