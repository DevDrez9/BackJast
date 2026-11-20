import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { ApiErrorResponseDto } from './api-error.dto';

export const SWAGGER_PATH = 'api/docs';

const API_DESCRIPTION = `
API REST del marketplace **Jast** (compra/venta con pagos QR y retención en escrow), Bolivia.

La guía funcional completa (flujos, máquinas de estado, request/response de cada endpoint) está en \`versionesProduccion/v4/\` del repo.
Este Swagger es la referencia **exacta** de cada endpoint: qué recibe, qué devuelve y qué errores lanza.

## Convenciones

- **Base URL:** \`http://localhost:4000\` (sin prefijo \`/api\`; las rutas empiezan directo, p. ej. \`/auth/login\`).
- **Autenticación:** \`Authorization: Bearer <accessToken>\`. El JWT dura 7 días y no hay refresh token; cerrar sesión = borrar el token en el cliente.
  En cada request el backend revalida que la cuenta siga \`ACTIVE\` (caché de 60 s): un usuario baneado recibe **401** aunque su token no haya vencido.
- **Roles:** \`BUYER\` (todo registro), \`SELLER\`, \`STORE_MANAGER\` (encargado de tienda), \`DELIVERY\` (repartidor de la plataforma), \`ADMIN\`. Un usuario puede tener varios.
- **Content-Type:** \`application/json\`, salvo los uploads (\`multipart/form-data\`).
- **Validación estricta:** el backend rechaza con **400** cualquier propiedad que no esté en el DTO
  (\`"property X should not exist"\`). No mandes campos de más.
- **Decimales:** precios y montos (\`price\`, \`totalAmount\`, \`amount\`, \`discountValue\`, \`monthlyCost\`, …) llegan como **string** (\`"5500.5"\`). Convertir con \`Number()\` antes de operar.
  En los requests se envían como **number**.
- **Fechas:** strings ISO-8601 UTC.
- **Ids:** UUID v4. Ojo con la diferencia entre \`User.id\` (userId), \`BuyerProfile.id\` (buyerId), \`SellerProfile.id\` (sellerId) y \`DeliveryProfile.id\` (repartidor).

## Formato de error (todos los endpoints)

\`\`\`json
{ "statusCode": 400, "message": "Texto del error", "error": "Bad Request" }
\`\`\`

\`message\` es un **array de strings** cuando falla la validación del DTO. Los 401 sin token devuelven \`{ "statusCode": 401, "message": "Unauthorized" }\`.

| Código | Cuándo |
|---|---|
| 400 | Validación de DTO o regla de negocio (mensaje en español) |
| 401 | Sin token / token inválido o vencido / cuenta no ACTIVE / credenciales inválidas |
| 403 | El usuario no tiene el rol requerido |
| 404 | Recurso no encontrado (o no te pertenece) |
| 409 | Conflicto (duplicado, ticket ya tomado) |
| 413 | Archivo > 5 MB |
| 429 | Rate limit: global 100 req/min por IP; algunos endpoints tienen límites propios |
| 500 | Error inesperado o falla de un servicio externo (pasarela de pagos, storage) |

## Tiempo real (no aparece en Swagger)

**Socket.IO** en el mismo host/puerto. Conectar con \`io(BASE_URL, { auth: { token: accessToken } })\`. Al conectar, cada usuario entra a su sala
personal y, si es dueño o encargado, a la sala de su tienda.

Eventos cliente→servidor: \`joinChat { chatSessionId }\`, \`sendMessage { chatSessionId, content }\`
(respaldo REST: \`POST /chat/sessions/:id/messages\`).

Eventos servidor→cliente:

| Evento | A quién | Payload |
|---|---|---|
| \`newMessage\` | sala de la conversación | Message |
| \`storeMessage\` | tienda (dueño + encargados) | Message del comprador |
| \`inboxMessage\` | comprador | Message de la tienda (aunque no esté en la sala) |
| \`newChatSession\` | tienda | ChatSession nueva |
| \`paymentConfirmed\` | dueño del QR (comprador, o tienda en destacados) | \`{ paymentIntentId, purpose, status, paidAt, orderIds }\` |
| \`newPaidOrder\` | tienda de cada orden pagada | igual que paymentConfirmed |
| \`shipmentUpdated\` | comprador y tiendas del envío | \`{ shipmentId, paymentIntentId, status, orders: [{ id, deliveryStatus }], orderIds, updatedAt }\` |
| \`error\` | quien envió | string |

Los eventos son best-effort: si el socket está caído, seguir con polling (\`GET /orders/:id\` o \`GET /payment-intents/:id\`).
`;

export function buildSwaggerDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Jast Marketplace API')
    .setDescription(API_DESCRIPTION)
    .setVersion('3.0')
    .addServer('http://localhost:4000', 'Local')
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'accessToken devuelto por /auth/register, /auth/login o /auth/2fa/verify',
    })
    .addTag('Auth', 'Registro, login, 2FA, KYC y recuperación de contraseña')
    .addTag('Users', 'Cambio de rol a vendedor, direcciones de entrega y derechos GDPR')
    .addTag('Categories', 'Árbol de categorías y subcategorías')
    .addTag('Products', 'Catálogo: búsqueda pública y gestión del vendedor')
    .addTag('Offers', 'Ofertas/descuentos temporales sobre productos')
    .addTag('Stores', 'Perfil y ubicación de recojo (zona + pin) de la tienda, catálogo, ranking, plan de suscripción y datos bancarios')
    .addTag('Storage', 'Subida de archivos (devuelve URLs para usar en otros endpoints)')
    .addTag('Cart', 'Carrito del comprador y checkout')
    .addTag('Orders', 'Órdenes, QR de pago, logística, confirmación y disputa')
    .addTag('Payments', 'Liquidaciones al vendedor')
    .addTag('Chat', 'Sesiones y mensajes de chat (REST). El envío en tiempo real es por Socket.IO')
    .addTag('Reviews', 'Reseñas de compras y respuestas del vendedor')
    .addTag('Notifications', 'Notificaciones in-app (polling)')
    .addTag('Admin & Support', 'Tickets de soporte/disputa y estadísticas')
    .addTag('Admin Panel', 'Backoffice: KYC, usuarios, planes, auditoría, disputas')
    .addTag('Health', 'Estado de base de datos y Redis')
    .addTag('Users - Direcciones', 'Direcciones de entrega del comprador (las usa el checkout)')
    .addTag('Users - Favoritos', 'Productos favoritos guardados en el servidor (sincronizados entre dispositivos)')
    .addTag('Users - Dispositivos (push)', 'Tokens FCM de cada dispositivo para notificaciones push')
    .addTag('Stores - Encargados', 'Encargados de tienda (máx. 4) y sus métricas de atención del chat')
    .addTag('Zonas de reparto', 'Zonas que escribe el admin, con su color: el comprador y la tienda eligen la suya (zona + pin, sin dirección escrita)')
    .addTag('Admin · Zonas de reparto', 'Alta, edición y baja de zonas con color (único por área de reparto)')
    .addTag('Delivery (repartidores)', 'Pool de envíos por zona, recojo, despacho interciudad y entrega con PIN')
    .addTag('Admin - Delivery', 'Repartidores, tarifas, asignación, fallas y reporte de liquidación')
    .addTag('Featured (destacados pagados)', 'Compra de días de destacado (QR)')
    .addTag('Admin - Destacados', 'Tarifas, cupos, cancelaciones e ingresos de destacados')
    .addTag('Payments - QR vencidos', 'Reportar el pago de un QR que venció sin confirmarse')
    .addTag('Admin - Pagos', 'Verificación manual de pagos de QR vencidos')
    .addTag('Analytics', 'Conteo de vistas de productos y tiendas')
    .addTag('Home', 'Destacados de la portada')
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    extraModels: [ApiErrorResponseDto],
    operationIdFactory: (controllerKey: string, methodKey: string) =>
      `${controllerKey.replace(/Controller$/, '')}_${methodKey}`,
  });
  return normalizeOpenApiTypes(document);
}

// ───────────────────────── Ajustes de tipos para los generadores de cliente

/** Campos numéricos que son decimales (no se convierten a integer). */
const DECIMAL_NAME = /(average|avg|perActiveHour|amount|price|fee|cost|lat|lng|percentage|ratio)/i;
/** Campos string que son fechas aunque no terminen en "At". */
const DATE_NAMES = new Set(['from', 'to', 'expirationDate', 'lockedUntil', 'confirmationDeadline']);
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T/;
/** Parámetros de query/path que son enteros. */
const INTEGER_PARAMS = /^(page|limit|offset|days|quantity|minDays|maxDays|maxSlots|estimatedDays)$/;

function fixProperty(name: string, prop: any) {
  if (!prop || typeof prop !== 'object' || prop.$ref) return;
  const example = prop.example;
  if (prop.type === 'string' && !prop.format && !prop.enum) {
    const looksLikeDate = name.endsWith('At') || DATE_NAMES.has(name);
    if (looksLikeDate && (example === undefined || example === null || (typeof example === 'string' && ISO_DATETIME.test(example)))) {
      prop.format = 'date-time';
    }
  }
  if (prop.type === 'number' && !DECIMAL_NAME.test(name) && (example === undefined || Number.isInteger(example))) {
    prop.type = 'integer';
  }
  if (prop.type === 'array' && prop.items) fixProperty(name, prop.items);
}

/**
 * Los decoradores dejan fechas como `string` sin formato y contadores como
 * `number`. Para que el front genere tipos correctos (DateTime / int):
 * - `*At`, `from`, `to`… → `format: date-time` (si el ejemplo es ISO-8601).
 * - Números con ejemplo entero que no son montos/promedios/coordenadas → `integer`.
 */
export function normalizeOpenApiTypes(document: OpenAPIObject): OpenAPIObject {
  for (const schema of Object.values(document.components?.schemas ?? {}) as any[]) {
    for (const [name, prop] of Object.entries<any>(schema.properties ?? {})) fixProperty(name, prop);
  }
  for (const pathItem of Object.values(document.paths ?? {}) as any[]) {
    for (const op of Object.values<any>(pathItem)) {
      for (const param of op?.parameters ?? []) {
        if (param?.schema?.type === 'number' && INTEGER_PARAMS.test(param.name)) param.schema.type = 'integer';
      }
    }
  }
  return document;
}

export function setupSwagger(app: INestApplication) {
  const document = buildSwaggerDocument(app);
  SwaggerModule.setup(SWAGGER_PATH, app, document, {
    jsonDocumentUrl: `${SWAGGER_PATH}-json`,
    yamlDocumentUrl: `${SWAGGER_PATH}-yaml`,
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'none',
      tagsSorter: 'alpha',
      displayRequestDuration: true,
    },
  });
  return document;
}
