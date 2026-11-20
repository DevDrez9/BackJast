# Soporte y disputas

Tickets de soporte/disputa y estadísticas.

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/support`](#post-support) | JWT (cualquier rol) | Crear ticket: disputar una orden o reportar una reseña |
| `GET` | [`/support/my-tickets`](#get-support-my-tickets) | JWT (cualquier rol) | Mis tickets (disputas y reportes que abrí) |
| `GET` | [`/support/tickets`](#get-support-tickets) | JWT y rol `ADMIN` | Listar tickets |
| `PATCH` | [`/support/ticket/{id}/resolve`](#patch-support-ticket-id-resolve) | JWT y rol `ADMIN` | Resolver ticket (y ejecutar la acción sobre la orden/reseña) |
| `GET` | [`/support/stats`](#get-support-stats) | JWT y rol `ADMIN` | Estadísticas del dashboard |

---

<a id="post-support"></a>

## `POST /support`

**Crear ticket: disputar una orden o reportar una reseña**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

**ORDER**: solo el comprador y con el pago HELD_IN_ESCROW; congela los fondos (orden → DISPUTED). **REVIEW**: el comprador o el vendedor de esa reseña. Solo un ticket abierto por entidad. La evidencia (imageUrls) se sube antes con `POST /storage/upload` (context=documents).

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `entityType` | `ORDER` \| `REVIEW` | sí | Solo ORDER (disputa de una orden) o REVIEW (reportar una reseña) están implementados |
| `relatedEntityId` | string | sí | Id de la orden o de la reseña |
| `reason` | string | sí | Se le quitan etiquetas HTML y se recorta a 1000 caracteres |
| `imageUrls` | string[] | no | URLs de evidencia subidas antes con /storage/upload |

Ejemplo:

```json
{
  "entityType": "ORDER",
  "relatedEntityId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "reason": "El producto llegó dañado",
  "imageUrls": [
    "http://localhost:3003/uploads/documents/uuid.webp"
  ]
}
```

### Respuesta `201`

Tipo: [SupportTicketEntity](esquemas.md#supportticketentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "creatorId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "supportAgentId": null,
  "entityType": "ORDER",
  "relatedEntityId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "reason": "El producto llegó dañado",
  "status": "OPEN",
  "imageUrls": [],
  "resolutionAction": "REFUND_BUYER",
  "resolutionNote": "Se devolvió el total al comprador",
  "refundedAmount": "150.5",
  "resolvedAt": null,
  "reference": "BNB-889211",
  "receiptUrl": null,
  "note": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `Ya hay una disputa abierta para esta orden` · `Solo el comprador puede disputar esta orden mediante este canal` · `Solo puedes disputar una orden cuyo pago esté retenido (HELD_IN_ESCROW)` · `La orden ya no está retenida en escrow o cambió concurrentemente` · `Ya hay un reporte abierto para esta reseña` · `No tienes permisos para reportar esta reseña` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **404**: `Orden no encontrada` · `Reseña no encontrada`

---

<a id="get-support-my-tickets"></a>

## `GET /support/my-tickets`

**Mis tickets (disputas y reportes que abrí)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` (cualquier rol).

Más recientes primero. Paginado `{ data, total, page, limit }` (page 1 y 50 por página por defecto). Cada ticket trae cómo se resolvió (`resolutionAction`, `resolutionNote`, `refundedAmount`, `resolvedAt`) y, en los PAYMENT, `reference`, `receiptUrl` y `note`.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `OPEN` \| `IN_PROGRESS` \| `RESOLVED` \| `CLOSED` | no |  |
| `entityType` | query | `ORDER` \| `REVIEW` \| `PAYMENT` | no | PAYMENT = reportes de pago de un QR vencido (se resuelven con /admin/payment-intents/:id/verify) |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [SupportTicketPageDto](esquemas.md#supportticketpagedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "creatorId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "supportAgentId": null,
      "entityType": "ORDER",
      "relatedEntityId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "reason": "El producto llegó dañado",
      "status": "OPEN",
      "imageUrls": [],
      "resolutionAction": "REFUND_BUYER",
      "resolutionNote": "Se devolvió el total al comprador",
      "refundedAmount": "150.5",
      "resolvedAt": null,
      "reference": "BNB-889211",
      "receiptUrl": null,
      "note": null,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null
    }
  ],
  "total": 3,
  "page": 1,
  "limit": 50
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`

---

<a id="get-support-tickets"></a>

## `GET /support/tickets`

**Listar tickets**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Más recientes primero. Filtros opcionales `status` y `entityType`. Paginado `{ data, total, page, limit }` (page 1 y 50 por página por defecto). Cada ticket trae `related { sellerId, storeName, amount, buyerEmail, title }` según su tipo (orden, pago o reseña) para listar sin pedir el detalle.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `status` | query | `OPEN` \| `IN_PROGRESS` \| `RESOLVED` \| `CLOSED` | no |  |
| `entityType` | query | `ORDER` \| `REVIEW` \| `PAYMENT` | no | PAYMENT = reportes de pago de un QR vencido (se resuelven con /admin/payment-intents/:id/verify) |
| `page` | query | integer | no |  |
| `limit` | query | integer | no |  |

### Respuesta `200`

Tipo: [AdminSupportTicketPageDto](esquemas.md#adminsupportticketpagedto)

```json
{
  "data": [
    {
      "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "creatorId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "supportAgentId": null,
      "entityType": "ORDER",
      "relatedEntityId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
      "reason": "El producto llegó dañado",
      "status": "OPEN",
      "imageUrls": [],
      "resolutionAction": "REFUND_BUYER",
      "resolutionNote": "Se devolvió el total al comprador",
      "refundedAmount": "150.5",
      "resolvedAt": null,
      "reference": "BNB-889211",
      "receiptUrl": null,
      "note": null,
      "createdAt": "2026-09-30T14:00:00.000Z",
      "updatedAt": "2026-09-30T14:00:00.000Z",
      "deletedAt": null,
      "related": {}
    }
  ],
  "total": 3,
  "page": 1,
  "limit": 50
}
```

### Errores

- **400**: Error de validación del body/query (message es un array con cada regla incumplida).
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`

---

<a id="patch-support-ticket-id-resolve"></a>

## `PATCH /support/ticket/{id}/resolve`

**Resolver ticket (y ejecutar la acción sobre la orden/reseña)**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

Solo tickets OPEN. Acciones: REFUND_BUYER (reembolso total por la pasarela, orden → REFUNDED, stock repuesto), PARTIAL_REFUND (devuelve amountToRefund y libera el resto al vendedor), RELEASE_TO_SELLER (inicia el payout), REMOVE_REVIEW (oculta la reseña), DISMISS o sin acción (solo cierra). Si la acción falla, el ticket vuelve a OPEN.

### Parámetros

| Nombre | En | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `id` | ruta | string | sí |  |

### Body (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `resolutionAction` | `REFUND_BUYER` \| `PARTIAL_REFUND` \| `RELEASE_TO_SELLER` \| `REMOVE_REVIEW` \| `DISMISS` | no | ORDER: REFUND_BUYER (reembolso total, orden→REFUNDED) · PARTIAL_REFUND (requiere amountToRefund; el resto se libera al vendedor) · RELEASE_TO_SELLER. REVIEW: REMOVE_REVIEW (oculta la reseña). DISMISS u omitido: solo cierra el ticket como RESOLVED |
| `amountToRefund` | number | no | Monto en Bs a devolver (solo PARTIAL_REFUND). Debe ser > 0 y < totalAmount de la orden |
| `refundDeliveryFee` | boolean | no | Solo REFUND_BUYER: devolver también el costo de envío (delivery + recargo interciudad) del envío de la orden. Se devuelve una sola vez por envío y nunca si el envío fue entregado (p. ej. entrega fallida o devuelto a la tienda). — por defecto `false` |
| `resolutionNote` | string | no | Nota de resolución visible para el usuario en «Mis tickets» — largo máx. 1000 |

Ejemplo:

```json
{
  "resolutionAction": "REFUND_BUYER",
  "amountToRefund": 150.5,
  "refundDeliveryFee": true,
  "resolutionNote": "Producto dañado según fotos del comprador"
}
```

### Respuesta `200`

Tipo: [SupportTicketEntity](esquemas.md#supportticketentity)

```json
{
  "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "creatorId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "supportAgentId": null,
  "entityType": "ORDER",
  "relatedEntityId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
  "reason": "El producto llegó dañado",
  "status": "OPEN",
  "imageUrls": [],
  "resolutionAction": "REFUND_BUYER",
  "resolutionNote": "Se devolvió el total al comprador",
  "refundedAmount": "150.5",
  "resolvedAt": null,
  "reference": "BNB-889211",
  "receiptUrl": null,
  "note": null,
  "createdAt": "2026-09-30T14:00:00.000Z",
  "updatedAt": "2026-09-30T14:00:00.000Z",
  "deletedAt": null
}
```

### Errores

- **400**: `El monto de devolución parcial debe ser mayor a 0 y menor al total de la orden` · `{mensaje de error de la pasarela de pagos}` · Error de validación de DTO (message: string[])
- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
- **404**: `Ticket no encontrado`
- **409**: `El ticket ya fue resuelto, cerrado o está siendo procesado por otro agente`
- **500**: `No se pudo procesar la devolución de fondos` · `Internal server error`

---

<a id="get-support-stats"></a>

## `GET /support/stats`

**Estadísticas del dashboard**

- **Acceso:** requiere `Authorization: Bearer <accessToken>` y rol `ADMIN`.

### Respuesta `200`

Tipo: [AdminStatsDto](esquemas.md#adminstatsdto)

```json
{
  "totalUsers": 152,
  "totalOrders": 87,
  "fundsInEscrow": "45230.5"
}
```

### Errores

- **401**: `Unauthorized` · `Usuario bloqueado o inexistente` · `Token temporal de 2FA no es válido para esta acción`
- **403**: `No tienes los roles necesarios para realizar esta acción`
