# 02 · Convenciones de la API

Reglas que valen para **todos** los endpoints. La referencia de cada endpoint está en [`api/`](api/README.md).

## Conexión

- **Base URL:** `http://localhost:4000` en desarrollo; en producción, el dominio HTTPS de la API. No hay prefijo `/api`: las rutas empiezan directo (`/auth/login`, `/orders`…).
- **Headers:** `Content-Type: application/json` y, en endpoints protegidos, `Authorization: Bearer <accessToken>`.
- **CORS:** solo se aceptan requests desde `FRONTEND_URL`.
- **Swagger interactivo:** `GET /api/docs` · JSON: `/api/docs-json` · YAML: `/api/docs-yaml`.

## Autenticación y sesión

| Situación | Qué hacer |
|---|---|
| Registro (`POST /auth/register`) | La respuesta trae `accessToken` + `user`. Queda logueado. |
| Login (`POST /auth/login`, por **celular** + contraseña) | Si trae `accessToken` → listo. Si trae `tempToken` → pedir el código 2FA y llamar a `POST /auth/2fa/verify` con `Authorization: Bearer <tempToken>`. El tempToken dura 5 min. |
| Logout | No hay endpoint de sesión: borrar el token en el cliente y, si se registró push, `DELETE /users/me/devices/:token`. |
| Cambiar contraseña con sesión | `POST /auth/change-password { currentPassword, newPassword }`. El token actual sigue válido hasta vencer. |
| Token vencido, cuenta baneada o eliminada | Cualquier endpoint responde **401** → volver al login. |

- El JWT dura **7 días** y no hay refresh token.
- En cada request se verifica que la cuenta siga `ACTIVE` (caché de 60 s): un baneo corta el acceso enseguida.
- 5 contraseñas incorrectas seguidas bloquean la cuenta 15 minutos.
- Al iniciar la app, y después de pasar a vendedor, llamar a `GET /users/me`: trae `displayName`, roles, perfil de comprador, tienda (KYC, cuenta bancaria, zona y pin de recojo, respuesta automática, `plan` con `benefits`, `planTerms`, `hasPickupLocation`), perfil de repartidor (con `riderType`) y membresía de encargado.
- **Nombre visible:** `displayName` es opcional en el registro y editable con `PATCH /users/me`. Nunca llega vacío: si el usuario no lo indicó se deriva del correo (`daniela.rojas@gmail.com` → «Daniela Rojas»). Es lo que se muestra en chat, reseñas, órdenes y ventas; el correo y el celular de otras personas solo aparecen donde hace falta coordinar una entrega.

## Roles

| Rol | Quién | Cómo se obtiene |
|---|---|---|
| `BUYER` | Comprador | Todo registro |
| `SELLER` | Dueño de tienda | Registro con `ci` o `POST /users/upgrade-to-seller` |
| `STORE_MANAGER` | Encargado de tienda | Lo crea el dueño (`POST /stores/staff`, máx. 4 activos) |
| `DELIVERY` | Repartidor de la plataforma (`riderType` `PRIORITY` o `STANDARD`) | Lo crea el admin (`POST /admin/delivery/riders`) o se aprueba su solicitud (`/delivery/application`) |
| `WAREHOUSE_OPERATOR` | Operador del depósito | Lo agrega el admin al depósito (`POST /admin/warehouses/:id/staff`) |
| `ADMIN` | Operador | Seed o asignado en la base |
| `SUPPORT` | — | Existe en el enum; recibe avisos de pagos reportados, sin endpoints propios |

Un usuario puede tener varios roles (todo vendedor también es comprador). Si llama a un endpoint sin el rol requerido recibe **403**.

### Ids: cuidado con cuál se manda

Cada perfil tiene su propio id: `User.id` (userId) ≠ `BuyerProfile.id` (buyerId) ≠ `SellerProfile.id` (sellerId) ≠ `DeliveryProfile.id` (repartidor) ≠ `StoreStaff.id` (encargado) ≠ `PaymentIntent.id` (el QR) ≠ `Shipment.id` (envío) ≠ `DeliveryRun.id` / `RunStop.id` (ruta y parada) ≠ `DeliveryZone.id` (zona) ≠ `PlanOption.id` (lo que se elige al suscribirse). Cada endpoint indica cuál espera; por ejemplo `/stores/:sellerId` usa el `SellerProfile.id` y `PATCH /admin/delivery/riders/:id` el `DeliveryProfile.id`.

## Tipos de datos

- **Montos:** llegan como **string** decimal (`"price": "120.5"`, `"totalAmount": "265"`). Convertir con `Number()` para operar. En los requests se mandan como **number**.
- **Fechas:** ISO-8601 en UTC (`"2026-10-02T15:00:00.000Z"`). Mostrar en hora de Bolivia (`America/La_Paz`). En el OpenAPI tienen `format: date-time`.
- **Enteros:** cantidades y contadores (`quantity`, `page`, `total`, `stockAvailable`, `unreadCount`…) son `integer` en el OpenAPI; promedios (`averageRating`) son `number`.
- **Opcionales:** llegan como `null`, no se omiten.
- **Ciudades:** el backend normaliza el nombre al guardar (`"sta cruz"` → `"Santa Cruz"`, `" el alto "` → `"El Alto"`). Conviene ofrecer una lista de ciudades en el front, pero no es obligatorio.
- **Validación estricta:** cualquier campo que no esté en el DTO da **400** (`"property X should not exist"`). En un PATCH mandar solo los campos editables, nunca el objeto completo.

## Paginación

Hay dos estilos, según el endpoint:

| Estilo | Request | Response |
|---|---|---|
| Por página | `?page=1&limit=20` | `{ data, total, page, limit }` (productos, mis compras, mis ventas, tickets, envíos del admin, rutas, verificaciones de identidad, solicitudes de repartidor) · `{ items, total, page, limit }` (notificaciones, reseñas, suscripciones del admin) |
| Por cursor (scroll infinito) | `?cursor=<nextCursor>&limit=20` | `{ data, nextCursor }` (`nextCursor: null` = última página) |

Desde v3, **mis compras, mis ventas y los tickets de soporte siempre vienen paginados** (page 1 por defecto; 20 por página en órdenes y 50 en tickets, máx. 100). La referencia de cada endpoint lo indica.

## Errores

Todos los errores tienen la misma forma:

```json
{ "statusCode": 400, "message": "Stock insuficiente para \"Polera oversize\"", "error": "Bad Request" }
```

- Errores de validación: `message` es un **array** de strings.
- 401 sin token: `{ "statusCode": 401, "message": "Unauthorized" }`.
- Los mensajes de negocio están en español y se pueden mostrar tal cual. La referencia lista el texto exacto de cada uno, para mapearlos a acciones de la interfaz (por ejemplo, `"Debes tener el KYC aprobado antes de publicar productos."` → botón «Verificar identidad»).

| Código | Cuándo |
|---|---|
| 400 | Validación o regla de negocio |
| 401 | Sin token, token inválido o vencido, cuenta no activa, credenciales incorrectas |
| 403 | No tiene el rol o no es dueño del recurso |
| 404 | No existe o no le pertenece |
| 409 | Conflicto (duplicado, ticket tomado por otro agente) |
| 413 | Archivo de más de 5 MB |
| 429 | Demasiadas solicitudes |
| 500 | Error inesperado o falla de un servicio externo (pasarela, storage) |

## Rate limits

| Endpoint | Límite |
|---|---|
| Todas las rutas | 100 req/min por IP |
| `POST /auth/login` | 5/min |
| `POST /auth/2fa/enable`, `/2fa/disable`, `/2fa/verify` | 5/min |
| `POST /auth/forgot-password` | 3/min |
| `POST /auth/change-password` | 5/min |
| `POST /auth/kyc/upload` | 3/hora |
| `POST /storage/upload`, `/storage/upload-multiple` | 10/min |
| `POST /payment-intents/:id/report-payment` | 5/min |
| `POST /analytics/views` | 60/min |
| `POST /orders/webhook/payment` | 10/min |
| Chat (Socket.IO) | 20 mensajes / 10 s · 30 joins / 10 s · 30 conexiones / min por IP |
| `POST /chat/sessions/:id/messages` (respaldo REST) | 20 / 10 s |

Un 429 debe mostrarse como «Demasiados intentos, espera un momento».

## Subida de archivos

Siempre en dos pasos: **subir el archivo → usar la URL** en el endpoint que corresponda.

```ts
const fd = new FormData();
files.forEach((f) => fd.append('files', f));   // máx. 5 archivos de 5 MB
fd.append('context', 'products');               // products | profiles | chat | documents | categories
const { data } = await api.post('/storage/upload-multiple', fd); // { urls: string[] }
await api.post('/products', { ...form, imageUrls: data.urls });
```

- No poner `Content-Type` a mano con `FormData`.
- Excepciones que reciben el archivo directo en multipart:
  - `PUT /identity/verifications/:id/documents/:kind`: campo `file`, JPG/PNG/WEBP/HEIC, 8 MB.
  - `POST /auth/kyc/upload` (flujo viejo): archivo + `ci`.

## Cliente HTTP de ejemplo

```ts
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
    const data = error.response?.data;
    if (status === 401 && !error.config.url?.startsWith('/auth/')) {
      localStorage.removeItem('accessToken');
      window.location.href = '/login';
    }
    const messages = Array.isArray(data?.message) ? data.message : [data?.message ?? 'Error de conexión'];
    return Promise.reject({ status, messages, raw: data });
  },
);
```
