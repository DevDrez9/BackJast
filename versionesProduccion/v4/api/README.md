# Referencia de la API — índice

226 endpoints agrupados por módulo. Cada archivo detalla, por endpoint: acceso (rol), parámetros, body con ejemplo, respuesta con ejemplo y errores con el mensaje exacto.

Base URL en desarrollo: `http://localhost:4000` (sin prefijo `/api`). Swagger interactivo: `GET /api/docs` · OpenAPI: [`../openapi.json`](../openapi.json).

## [Autenticación](01-auth.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/auth/register`](01-auth.md#post-auth-register) | Público | Registrar usuario (comprador, o comprador + vendedor si envía ci) |
| `POST` | [`/auth/login`](01-auth.md#post-auth-login) | Público | Iniciar sesión con celular + contraseña |
| `POST` | [`/auth/kyc/upload`](01-auth.md#post-auth-kyc-upload) | JWT y rol `SELLER` | Subir foto del carnet para KYC (vendedor) |
| `POST` | [`/auth/2fa/generate`](01-auth.md#post-auth-2fa-generate) | JWT y rol `SELLER` | Generar secreto 2FA y QR (vendedor) |
| `POST` | [`/auth/2fa/enable`](01-auth.md#post-auth-2fa-enable) | JWT y rol `SELLER` | Activar 2FA confirmando un código (vendedor) |
| `POST` | [`/auth/2fa/disable`](01-auth.md#post-auth-2fa-disable) | JWT y rol `SELLER` | Desactivar 2FA (vendedor) |
| `POST` | [`/auth/2fa/verify`](01-auth.md#post-auth-2fa-verify) | `Authorization: Bearer <tempToken>` (el devuelto por /auth/login, válido 5 min) — NO el accessToken | Completar el login con el código 2FA |
| `POST` | [`/auth/forgot-password`](01-auth.md#post-auth-forgot-password) | Público | Solicitar email de recuperación de contraseña |
| `POST` | [`/auth/change-password`](01-auth.md#post-auth-change-password) | JWT (cualquier rol) | Cambiar mi contraseña (con sesión iniciada) |
| `POST` | [`/auth/reset-password`](01-auth.md#post-auth-reset-password) | Público | Restablecer contraseña con el token del email |

## [Usuarios](02-usuarios.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/users/me`](02-usuarios.md#get-users-me) | JWT (cualquier rol) | Mi perfil |
| `PATCH` | [`/users/me`](02-usuarios.md#patch-users-me) | JWT (cualquier rol) | Editar mi perfil (nombre, foto y preferencias) |
| `POST` | [`/users/upgrade-to-seller`](02-usuarios.md#post-users-upgrade-to-seller) | JWT (cualquier rol) | Convertirme en vendedor (crea mi tienda) |
| `POST` | [`/users/export-data`](02-usuarios.md#post-users-export-data) | JWT (cualquier rol) | Exportar mis datos personales (GDPR) |
| `POST` | [`/users/delete-account`](02-usuarios.md#post-users-delete-account) | JWT (cualquier rol) | Eliminar mi cuenta (soft delete, GDPR) |

## [Direcciones de entrega](03-direcciones.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/users/me/addresses`](03-direcciones.md#get-users-me-addresses) | JWT y rol `BUYER` | Mis direcciones de entrega |
| `POST` | [`/users/me/addresses`](03-direcciones.md#post-users-me-addresses) | JWT y rol `BUYER` | Agregar dirección de entrega |
| `PATCH` | [`/users/me/addresses/{id}`](03-direcciones.md#patch-users-me-addresses-id) | JWT y rol `BUYER` | Editar dirección |
| `DELETE` | [`/users/me/addresses/{id}`](03-direcciones.md#delete-users-me-addresses-id) | JWT y rol `BUYER` | Eliminar dirección |

## [Favoritos](27-favoritos.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/users/me/favorites`](27-favoritos.md#get-users-me-favorites) | JWT (cualquier rol) | Mis favoritos |
| `POST` | [`/users/me/favorites`](27-favoritos.md#post-users-me-favorites) | JWT (cualquier rol) | Agregar un producto a favoritos |
| `GET` | [`/users/me/favorites/ids`](27-favoritos.md#get-users-me-favorites-ids) | JWT (cualquier rol) | Ids de mis productos favoritos (para pintar los corazones) |
| `POST` | [`/users/me/favorites/sync`](27-favoritos.md#post-users-me-favorites-sync) | JWT (cualquier rol) | Subir los favoritos guardados en el teléfono |
| `DELETE` | [`/users/me/favorites/{productId}`](27-favoritos.md#delete-users-me-favorites-productid) | JWT (cualquier rol) | Quitar un producto de favoritos |

## [Dispositivos para notificaciones push](28-dispositivos-push.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/users/me/devices`](28-dispositivos-push.md#post-users-me-devices) | JWT (cualquier rol) | Registrar el token push (FCM) de este dispositivo |
| `GET` | [`/users/me/devices`](28-dispositivos-push.md#get-users-me-devices) | JWT (cualquier rol) | Mis dispositivos registrados para push |
| `DELETE` | [`/users/me/devices/{token}`](28-dispositivos-push.md#delete-users-me-devices-token) | JWT (cualquier rol) | Quitar el token push de este dispositivo (cerrar sesión) |

## [Categorías](04-categorias.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/categories`](04-categorias.md#get-categories) | Público | Listar categorías con sus subcategorías |
| `POST` | [`/categories`](04-categorias.md#post-categories) | JWT y rol `ADMIN` | Crear categoría |
| `POST` | [`/categories/{id}/subcategories`](04-categorias.md#post-categories-id-subcategories) | JWT y rol `ADMIN` | Crear subcategoría dentro de una categoría |
| `PATCH` | [`/categories/{id}`](04-categorias.md#patch-categories-id) | JWT y rol `ADMIN` | Editar categoría (nombre y/o imagen) |
| `DELETE` | [`/categories/{id}`](04-categorias.md#delete-categories-id) | JWT y rol `ADMIN` | Eliminar categoría (soft delete) |
| `GET` | [`/categories/subcategories/{id}/measurement-fields`](04-categorias.md#get-categories-subcategories-id-measurement-fields) | Público | Medidas de ropa que pide una subcategoría |
| `PATCH` | [`/categories/subcategories/{id}`](04-categorias.md#patch-categories-subcategories-id) | JWT y rol `ADMIN` | Editar subcategoría (nombre, imagen y/o medidas requeridas) |
| `DELETE` | [`/categories/subcategories/{id}`](04-categorias.md#delete-categories-subcategories-id) | JWT y rol `ADMIN` | Eliminar subcategoría (soft delete) |

## [Productos](05-productos.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/products`](05-productos.md#get-products) | Público | Buscar / listar productos del catálogo |
| `POST` | [`/products`](05-productos.md#post-products) | JWT y rol `SELLER` | Publicar un producto |
| `GET` | [`/products/mine`](05-productos.md#get-products-mine) | JWT y rol `SELLER` | Mis productos (todos los estados) |
| `GET` | [`/products/{id}`](05-productos.md#get-products-id) | Público | Detalle de un producto |
| `PATCH` | [`/products/{id}`](05-productos.md#patch-products-id) | JWT y rol `SELLER` | Editar mi producto |
| `DELETE` | [`/products/{id}`](05-productos.md#delete-products-id) | JWT y rol `SELLER` | Eliminar mi producto |
| `POST` | [`/products/reindex`](05-productos.md#post-products-reindex) | JWT y rol `ADMIN` | Reindexar el catálogo en MeiliSearch |
| `PATCH` | [`/products/{id}/status`](05-productos.md#patch-products-id-status) | JWT y rol `SELLER` | Pausar o reactivar mi producto |

## [Ofertas](06-ofertas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/offers`](06-ofertas.md#post-offers) | JWT y rol `SELLER` | Crear oferta sobre mi producto |
| `GET` | [`/offers/product/{id}`](06-ofertas.md#get-offers-product-id) | Público | Oferta activa de un producto |
| `GET` | [`/offers/mine`](06-ofertas.md#get-offers-mine) | JWT y rol `SELLER` | Listar mis ofertas (todas, cualquier estado) |
| `PATCH` | [`/offers/{id}/cancel`](06-ofertas.md#patch-offers-id-cancel) | JWT y rol `SELLER` | Cancelar mi oferta |

## [Tiendas](07-tiendas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/stores/me/earnings`](07-tiendas.md#get-stores-me-earnings) | JWT y rol `SELLER` | Ingresos y ganancia real de mi tienda (solo el dueño) |
| `GET` | [`/stores/top-rated`](07-tiendas.md#get-stores-top-rated) | Público | Ranking de tiendas mejor calificadas (por ciudad o nacional) |
| `PATCH` | [`/stores/bank-details`](07-tiendas.md#patch-stores-bank-details) | JWT y rol `SELLER` | Configurar / actualizar mi cuenta bancaria |
| `GET` | [`/stores/bank-details`](07-tiendas.md#get-stores-bank-details) | JWT y rol `SELLER` | Ver mi cuenta bancaria (enmascarada) |
| `GET` | [`/stores/subscription/plans`](07-tiendas.md#get-stores-subscription-plans) | Público | Planes de suscripción disponibles (alias de GET /plans) |
| `PATCH` | [`/stores/profile`](07-tiendas.md#patch-stores-profile) | JWT y rol `SELLER` | Editar el perfil público de mi tienda |
| `GET` | [`/stores/{sellerId}/catalog`](07-tiendas.md#get-stores-sellerid-catalog) | Público | Catálogo de una tienda por fecha de publicación |
| `GET` | [`/stores/{sellerId}`](07-tiendas.md#get-stores-sellerid) | Público | Perfil público de una tienda |

## [Encargados de tienda](08-encargados.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/stores/staff/me/metrics`](08-encargados.md#get-stores-staff-me-metrics) | JWT y rol `STORE_MANAGER` | Mis métricas de respuesta (encargado) |
| `GET` | [`/stores/staff/metrics`](08-encargados.md#get-stores-staff-metrics) | JWT y rol `SELLER` | Eficiencia de los encargados: mensajes respondidos por hora |
| `GET` | [`/stores/staff`](08-encargados.md#get-stores-staff) | JWT y rol `SELLER` | Listar encargados de mi tienda |
| `POST` | [`/stores/staff`](08-encargados.md#post-stores-staff) | JWT y rol `SELLER` | Agregar encargado (máximo 4 activos) |
| `PATCH` | [`/stores/staff/{id}`](08-encargados.md#patch-stores-staff-id) | JWT y rol `SELLER` | Activar/desactivar encargado o cambiar permisos |
| `DELETE` | [`/stores/staff/{id}`](08-encargados.md#delete-stores-staff-id) | JWT y rol `SELLER` | Quitar encargado |

## [Archivos (storage)](09-archivos.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/storage/upload`](09-archivos.md#post-storage-upload) | JWT (cualquier rol) | Subir un archivo |
| `POST` | [`/storage/upload-multiple`](09-archivos.md#post-storage-upload-multiple) | JWT (cualquier rol) | Subir hasta 5 archivos |

## [Portada](10-portada.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/home/featured`](10-portada.md#get-home-featured) | Público | Destacados de la portada (productos o tiendas) |

## [Vistas (analytics)](11-vistas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/analytics/views`](11-vistas.md#post-analytics-views) | Público | Registrar una vista (clic) de producto o tienda |

## [Carrito](12-carrito.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/cart`](12-carrito.md#get-cart) | JWT y rol `BUYER` | Ver mi carrito |
| `POST` | [`/cart/items`](12-carrito.md#post-cart-items) | JWT y rol `BUYER` | Agregar producto al carrito |
| `PATCH` | [`/cart/items/{itemId}`](12-carrito.md#patch-cart-items-itemid) | JWT y rol `BUYER` | Cambiar la cantidad de un ítem del carrito |
| `DELETE` | [`/cart/items/{itemId}`](12-carrito.md#delete-cart-items-itemid) | JWT y rol `BUYER` | Quitar un ítem del carrito |
| `POST` | [`/cart/quote`](12-carrito.md#post-cart-quote) | JWT y rol `BUYER` | Cotizar el carrito (productos + envío) antes de generar el QR |
| `POST` | [`/cart/checkout`](12-carrito.md#post-cart-checkout) | JWT y rol `BUYER` | Checkout del carrito: un solo QR con todo (productos + envío) |

## [Órdenes y pagos](13-ordenes.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/orders`](13-ordenes.md#post-orders) | JWT y rol `BUYER` | Comprar ahora: crear orden + QR de pago (producto + envío) |
| `POST` | [`/orders/quote`](13-ordenes.md#post-orders-quote) | JWT y rol `BUYER` | Cotizar "comprar ahora" (producto + envío) antes de generar el QR |
| `GET` | [`/orders/my-purchases`](13-ordenes.md#get-orders-my-purchases) | JWT y rol `BUYER` | Mis compras |
| `GET` | [`/orders/my-sales`](13-ordenes.md#get-orders-my-sales) | JWT y rol `SELLER` o `STORE_MANAGER` | Mis ventas |
| `GET` | [`/orders/{id}`](13-ordenes.md#get-orders-id) | JWT (cualquier rol) | Detalle de una orden |
| `POST` | [`/orders/webhook/payment`](13-ordenes.md#post-orders-webhook-payment) | header `X-Signature` (HMAC), sin JWT | [Server-to-server] Webhook de la pasarela de pagos |
| `PATCH` | [`/orders/{id}/ready`](13-ordenes.md#patch-orders-id-ready) | JWT y rol `SELLER` o `STORE_MANAGER` | Marcar pedido como listo para que el repartidor lo recoja |
| `GET` | [`/orders/{id}/delivery-code`](13-ordenes.md#get-orders-id-delivery-code) | JWT y rol `BUYER` | PIN de entrega (comprador) |
| `POST` | [`/orders/{id}/cancel`](13-ordenes.md#post-orders-id-cancel) | JWT y rol `BUYER` | Cancelar una orden que todavía no pagué |
| `POST` | [`/orders/{id}/confirm-receipt`](13-ordenes.md#post-orders-id-confirm-receipt) | JWT y rol `BUYER` | Confirmar que recibí el pedido (comprador) |
| `POST` | [`/orders/{id}/dispute`](13-ordenes.md#post-orders-id-dispute) | JWT y rol `BUYER` | Abrir disputa sobre mi compra |

## [QR vencidos (usuario)](14-qr-vencidos.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/payment-intents/me/last-expired`](14-qr-vencidos.md#get-payment-intents-me-last-expired) | JWT (cualquier rol) | Mi último QR vencido (compra o destacado) |
| `GET` | [`/payment-intents/{id}`](14-qr-vencidos.md#get-payment-intents-id) | JWT (cualquier rol) | Ver un checkout completo por su QR (pago, envíos y órdenes) |
| `POST` | [`/payment-intents/{id}/report-payment`](14-qr-vencidos.md#post-payment-intents-id-report-payment) | JWT (cualquier rol) | Reportar que pagué un QR que ya venció |

## [Liquidaciones al vendedor](15-liquidaciones.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/payments/my-payouts`](15-liquidaciones.md#get-payments-my-payouts) | JWT y rol `SELLER` | Mis liquidaciones (payouts) |

## [Repartidor](16-repartidor.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery/available`](16-repartidor.md#get-delivery-available) | JWT y rol `DELIVERY` | Pool de envíos disponibles en mi zona de reparto |
| `GET` | [`/delivery/shipments`](16-repartidor.md#get-delivery-shipments) | JWT y rol `DELIVERY` | Mis envíos asignados |
| `GET` | [`/delivery/shipments/{id}`](16-repartidor.md#get-delivery-shipments-id) | JWT y rol `DELIVERY` | Detalle de un envío asignado |
| `POST` | [`/delivery/shipments/{id}/claim`](16-repartidor.md#post-delivery-shipments-id-claim) | JWT y rol `DELIVERY` | Tomar un envío del pool |
| `POST` | [`/delivery/orders/{orderId}/pickup`](16-repartidor.md#post-delivery-orders-orderid-pickup) | JWT y rol `DELIVERY` | Marcar una orden como recogida en su tienda |
| `POST` | [`/delivery/shipments/{id}/start`](16-repartidor.md#post-delivery-shipments-id-start) | JWT y rol `DELIVERY` | Envío local: salir rumbo al comprador (PICKED_UP → IN_TRANSIT) |
| `POST` | [`/delivery/shipments/{id}/dispatch`](16-repartidor.md#post-delivery-shipments-id-dispatch) | JWT y rol `DELIVERY` | Envío interciudad: entregar al transporte (PICKED_UP → WITH_CARRIER) |
| `POST` | [`/delivery/shipments/{id}/deliver`](16-repartidor.md#post-delivery-shipments-id-deliver) | JWT y rol `DELIVERY` | Confirmar la entrega con el PIN del comprador |
| `POST` | [`/delivery/shipments/{id}/fail`](16-repartidor.md#post-delivery-shipments-id-fail) | JWT y rol `DELIVERY` | Reportar entrega fallida |

## [Chat (REST)](17-chat.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/chat/sessions`](17-chat.md#post-chat-sessions) | JWT (cualquier rol) | Abrir (o recuperar) el chat con el vendedor de un producto |
| `GET` | [`/chat/sessions`](17-chat.md#get-chat-sessions) | JWT (cualquier rol) | Listar mis conversaciones |
| `GET` | [`/chat/sessions/counts`](17-chat.md#get-chat-sessions-counts) | JWT (cualquier rol) | Contadores de conversaciones por etapa (badges de pestañas) |
| `GET` | [`/chat/unread-count`](17-chat.md#get-chat-unread-count) | JWT (cualquier rol) | Total de mensajes no leídos (badge) |
| `POST` | [`/chat/sessions/{sessionId}/read`](17-chat.md#post-chat-sessions-sessionid-read) | JWT (cualquier rol) | Marcar una conversación como leída |
| `POST` | [`/chat/sessions/{sessionId}/messages`](17-chat.md#post-chat-sessions-sessionid-messages) | JWT (cualquier rol) | Enviar un mensaje por REST (respaldo del socket) |
| `GET` | [`/chat/sessions/{sessionId}/messages`](17-chat.md#get-chat-sessions-sessionid-messages) | JWT (cualquier rol) | Historial de mensajes de una conversación |

## [Reseñas](18-resenas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/reviews/order/{orderId}`](18-resenas.md#post-reviews-order-orderid) | JWT y rol `BUYER` | Reseñar una compra |
| `GET` | [`/reviews/product/{productId}`](18-resenas.md#get-reviews-product-productid) | Público | Reseñas de un producto + promedio |
| `GET` | [`/reviews/seller/{sellerId}`](18-resenas.md#get-reviews-seller-sellerid) | Público | Reseñas de una tienda (vendedor) + promedio |
| `GET` | [`/reviews/mine`](18-resenas.md#get-reviews-mine) | JWT y rol `BUYER` | Mis reseñas |
| `PATCH` | [`/reviews/{id}`](18-resenas.md#patch-reviews-id) | JWT y rol `BUYER` | Editar mi reseña |
| `DELETE` | [`/reviews/{id}`](18-resenas.md#delete-reviews-id) | JWT y rol `ADMIN` | Ocultar una reseña (moderación) |
| `POST` | [`/reviews/{id}/reply`](18-resenas.md#post-reviews-id-reply) | JWT y rol `SELLER` | Responder una reseña recibida (vendedor) |
| `DELETE` | [`/reviews/mine/{id}`](18-resenas.md#delete-reviews-mine-id) | JWT y rol `BUYER` | Eliminar mi reseña (soft delete) |

## [Notificaciones](19-notificaciones.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/notifications`](19-notificaciones.md#get-notifications) | JWT (cualquier rol) | Mis notificaciones NO leídas (paginado) |
| `GET` | [`/notifications/history`](19-notificaciones.md#get-notifications-history) | JWT (cualquier rol) | Historial completo de notificaciones (leídas y no leídas) |
| `PATCH` | [`/notifications/read-all`](19-notificaciones.md#patch-notifications-read-all) | JWT (cualquier rol) | Marcar todas como leídas |
| `PATCH` | [`/notifications/{id}/read`](19-notificaciones.md#patch-notifications-id-read) | JWT (cualquier rol) | Marcar una notificación como leída |

## [Destacados pagados (tienda)](20-destacados.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/featured/credits`](20-destacados.md#get-featured-credits) | JWT y rol `SELLER` | Mis premios de destacado (beneficio del plan) y avance |
| `POST` | [`/featured/credits/{id}/redeem`](20-destacados.md#post-featured-credits-id-redeem) | JWT y rol `SELLER` | Canjear un premio por días de destacado de un producto |
| `GET` | [`/featured/rates`](20-destacados.md#get-featured-rates) | Público | Tarifas diarias de destacado vigentes |
| `GET` | [`/featured/availability`](20-destacados.md#get-featured-availability) | Público | Precio y cupos disponibles para un rango |
| `POST` | [`/featured/placements`](20-destacados.md#post-featured-placements) | JWT y rol `SELLER` | Comprar días de destacado (genera QR) |
| `GET` | [`/featured/placements/mine`](20-destacados.md#get-featured-placements-mine) | JWT y rol `SELLER` | Mis destacados |

## [Soporte y disputas](21-soporte.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/support`](21-soporte.md#post-support) | JWT (cualquier rol) | Crear ticket: disputar una orden o reportar una reseña |
| `GET` | [`/support/my-tickets`](21-soporte.md#get-support-my-tickets) | JWT (cualquier rol) | Mis tickets (disputas y reportes que abrí) |
| `GET` | [`/support/tickets`](21-soporte.md#get-support-tickets) | JWT y rol `ADMIN` | Listar tickets |
| `PATCH` | [`/support/ticket/{id}/resolve`](21-soporte.md#patch-support-ticket-id-resolve) | JWT y rol `ADMIN` | Resolver ticket (y ejecutar la acción sobre la orden/reseña) |
| `GET` | [`/support/stats`](21-soporte.md#get-support-stats) | JWT y rol `ADMIN` | Estadísticas del dashboard |

## [Panel de administración](22-admin.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/users`](22-admin.md#get-admin-users) | JWT y rol `ADMIN` | Listar usuarios |
| `GET` | [`/admin/kyc-pending`](22-admin.md#get-admin-kyc-pending) | JWT y rol `ADMIN` | Vendedores con KYC por revisar (PENDING y MANUAL_REVIEW) |
| `PATCH` | [`/admin/kyc/{sellerId}`](22-admin.md#patch-admin-kyc-sellerid) | JWT y rol `ADMIN` | Cambiar el estado KYC de un vendedor (aprobar / rechazar) |
| `PATCH` | [`/admin/users/{userId}/status`](22-admin.md#patch-admin-users-userid-status) | JWT y rol `ADMIN` | Cambiar el estado de cuenta de un usuario (banear / reactivar) |
| `PATCH` | [`/admin/users/{userId}/strikes/reset`](22-admin.md#patch-admin-users-userid-strikes-reset) | JWT y rol `ADMIN` | Resetear strikes del chat a 0 |
| `GET` | [`/admin/audit-logs`](22-admin.md#get-admin-audit-logs) | JWT y rol `ADMIN` | Registros de auditoría |
| `PATCH` | [`/admin/orders/{orderId}/resolve-dispute`](22-admin.md#patch-admin-orders-orderid-resolve-dispute) | JWT y rol `ADMIN` | Resolver la disputa de una orden |

## [Admin: logística](23-admin-delivery.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/admin/delivery/riders`](23-admin-delivery.md#post-admin-delivery-riders) | JWT y rol `ADMIN` | Crear cuenta de repartidor (verificada) |
| `GET` | [`/admin/delivery/riders`](23-admin-delivery.md#get-admin-delivery-riders) | JWT y rol `ADMIN` | Listar repartidores |
| `PATCH` | [`/admin/delivery/riders/{id}`](23-admin-delivery.md#patch-admin-delivery-riders-id) | JWT y rol `ADMIN` | Verificar / activar / editar repartidor |
| `GET` | [`/admin/delivery/rates`](23-admin-delivery.md#get-admin-delivery-rates) | JWT y rol `ADMIN` | Tarifas fijas de delivery |
| `POST` | [`/admin/delivery/rates`](23-admin-delivery.md#post-admin-delivery-rates) | JWT y rol `ADMIN` | Crear o actualizar tarifa fija de delivery |
| `DELETE` | [`/admin/delivery/rates/{id}`](23-admin-delivery.md#delete-admin-delivery-rates-id) | JWT y rol `ADMIN` | Eliminar tarifa de delivery |
| `GET` | [`/admin/delivery/intercity-rates`](23-admin-delivery.md#get-admin-delivery-intercity-rates) | JWT y rol `ADMIN` | Recargos interciudad |
| `POST` | [`/admin/delivery/intercity-rates`](23-admin-delivery.md#post-admin-delivery-intercity-rates) | JWT y rol `ADMIN` | Crear o actualizar recargo interciudad (envío + delivery extra) |
| `DELETE` | [`/admin/delivery/intercity-rates/{id}`](23-admin-delivery.md#delete-admin-delivery-intercity-rates-id) | JWT y rol `ADMIN` | Eliminar recargo interciudad |
| `GET` | [`/admin/delivery/shipments`](23-admin-delivery.md#get-admin-delivery-shipments) | JWT y rol `ADMIN` | Listar envíos |
| `PATCH` | [`/admin/delivery/shipments/{id}/assign`](23-admin-delivery.md#patch-admin-delivery-shipments-id-assign) | JWT y rol `ADMIN` | Asignar / reasignar repartidor |
| `POST` | [`/admin/delivery/shipments/{id}/arrived`](23-admin-delivery.md#post-admin-delivery-shipments-id-arrived) | JWT y rol `ADMIN` | Interciudad: llegó a la ciudad destino (WITH_CARRIER → AT_DEST_CITY) |
| `POST` | [`/admin/delivery/shipments/{id}/fail`](23-admin-delivery.md#post-admin-delivery-shipments-id-fail) | JWT y rol `ADMIN` | Marcar envío como fallido |
| `POST` | [`/admin/delivery/shipments/{id}/retry`](23-admin-delivery.md#post-admin-delivery-shipments-id-retry) | JWT y rol `ADMIN` | Reintentar entrega tras una falla |
| `POST` | [`/admin/delivery/shipments/{id}/return`](23-admin-delivery.md#post-admin-delivery-shipments-id-return) | JWT y rol `ADMIN` | Devolver envío a la tienda tras una falla |
| `GET` | [`/admin/delivery/report`](23-admin-delivery.md#get-admin-delivery-report) | JWT y rol `ADMIN` | Reporte de entregas por repartidor (para liquidar fuera de la app) |

## [Admin: destacados](24-admin-destacados.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/featured/credits`](24-admin-destacados.md#get-admin-featured-credits) | JWT y rol `ADMIN` | Premios de destacado de las tiendas (beneficio "cada N ventas") |
| `GET` | [`/admin/featured/rates`](24-admin-destacados.md#get-admin-featured-rates) | JWT y rol `ADMIN` | Todas las tarifas de destacado |
| `POST` | [`/admin/featured/rates`](24-admin-destacados.md#post-admin-featured-rates) | JWT y rol `ADMIN` | Crear o actualizar tarifa diaria de destacado |
| `DELETE` | [`/admin/featured/rates/{id}`](24-admin-destacados.md#delete-admin-featured-rates-id) | JWT y rol `ADMIN` | Eliminar (o desactivar si tiene compras) una tarifa |
| `GET` | [`/admin/featured/placements`](24-admin-destacados.md#get-admin-featured-placements) | JWT y rol `ADMIN` | Listar destacados comprados |
| `PATCH` | [`/admin/featured/placements/{id}/cancel`](24-admin-destacados.md#patch-admin-featured-placements-id-cancel) | JWT y rol `ADMIN` | Cancelar destacado (reembolso prorrateado opcional) |
| `GET` | [`/admin/featured/revenue`](24-admin-destacados.md#get-admin-featured-revenue) | JWT y rol `ADMIN` | Ingresos por destacados por día |

## [Admin: verificación de pagos](25-admin-pagos.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/payment-intents/{id}`](25-admin-pagos.md#get-admin-payment-intents-id) | JWT y rol `ADMIN` | Detalle de un pago (QR) para verificarlo |
| `POST` | [`/admin/payment-intents/{id}/verify`](25-admin-pagos.md#post-admin-payment-intents-id-verify) | JWT y rol `ADMIN` | Verificación manual: el pago SÍ entró en la pasarela |
| `POST` | [`/admin/payment-intents/{id}/reject-report`](25-admin-pagos.md#post-admin-payment-intents-id-reject-report) | JWT y rol `ADMIN` | Rechazar el reporte: el pago NO está en la pasarela |

## [Salud del servicio](26-salud.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/health`](26-salud.md#get-health) | Público | Health check (base de datos y Redis) |

## [Zonas de reparto](29-zonas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery-zones`](29-zonas.md#get-delivery-zones) | Público | Zonas de reparto para elegir |

## [Configuración de mapas](30-mapas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/config/maps`](30-mapas.md#get-config-maps) | Público | Configuración de mapas para el front |

## [Planes (público)](31-planes.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/plans`](31-planes.md#get-plans) | Público | Planes disponibles para las tiendas |

## [Mi suscripción (tienda)](32-mi-suscripcion.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/stores/me/subscription`](32-mi-suscripcion.md#get-stores-me-subscription) | JWT y rol `SELLER` | Mi plan |
| `POST` | [`/stores/me/subscription`](32-mi-suscripcion.md#post-stores-me-subscription) | JWT y rol `SELLER` | Elegir un plan |
| `PATCH` | [`/stores/me/subscription`](32-mi-suscripcion.md#patch-stores-me-subscription) | JWT y rol `SELLER` | Renovación automática / cancelar al fin del período |
| `POST` | [`/stores/me/subscription/renew`](32-mi-suscripcion.md#post-stores-me-subscription-renew) | JWT y rol `SELLER` | Renovar mi plan |
| `DELETE` | [`/stores/me/subscription/pending`](32-mi-suscripcion.md#delete-stores-me-subscription-pending) | JWT y rol `SELLER` | Cancelar el pago de plan pendiente |

## [Custodia QR: etiquetas, QR de entrega, escaneo y rastreo](33-custodia-qr.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `POST` | [`/handoffs/scan`](33-custodia-qr.md#post-handoffs-scan) | JWT y rol `DELIVERY` o `WAREHOUSE_OPERATOR` o `ADMIN` | Escanear un QR de custodia |
| `GET` | [`/orders/{orderId}/label`](33-custodia-qr.md#get-orders-orderid-label) | JWT y rol `SELLER` o `STORE_MANAGER` | Etiqueta QR del paquete (para imprimir) |
| `GET` | [`/orders/{orderId}/delivery-qr`](33-custodia-qr.md#get-orders-orderid-delivery-qr) | JWT (cualquier rol) | Mi QR de entrega (comprador) |
| `GET` | [`/shipments/{id}/tracking`](33-custodia-qr.md#get-shipments-id-tracking) | JWT (cualquier rol) | Rastreo de un envío |
| `GET` | [`/shipments/{id}/custody`](33-custodia-qr.md#get-shipments-id-custody) | JWT (cualquier rol) | Historial de custodia del envío |

## [Rutas del repartidor estándar](34-rutas-repartidor.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery/runs/available`](34-rutas-repartidor.md#get-delivery-runs-available) | JWT y rol `DELIVERY` | Rutas estándar disponibles en mi zona |
| `GET` | [`/delivery/runs`](34-rutas-repartidor.md#get-delivery-runs) | JWT y rol `DELIVERY` | Mis rutas (activas; ?all=true incluye terminadas) |
| `GET` | [`/delivery/runs/{id}`](34-rutas-repartidor.md#get-delivery-runs-id) | JWT y rol `DELIVERY` | Detalle de mi ruta (paradas en orden, ETA, geometría) |
| `POST` | [`/delivery/runs/{id}/accept`](34-rutas-repartidor.md#post-delivery-runs-id-accept) | JWT y rol `DELIVERY` | Aceptar una ruta |
| `POST` | [`/delivery/runs/{id}/start`](34-rutas-repartidor.md#post-delivery-runs-id-start) | JWT y rol `DELIVERY` | Iniciar la ruta |
| `POST` | [`/delivery/runs/{id}/stops/{stopId}/arrived`](34-rutas-repartidor.md#post-delivery-runs-id-stops-stopid-arrived) | JWT y rol `DELIVERY` | Botón "Llegué" (si el GPS falla): avisa a la tienda o al comprador |
| `POST` | [`/delivery/runs/{id}/stops/{stopId}/fail`](34-rutas-repartidor.md#post-delivery-runs-id-stops-stopid-fail) | JWT y rol `DELIVERY` | Recojo fallido en una tienda |
| `POST` | [`/delivery/location`](34-rutas-repartidor.md#post-delivery-location) | JWT y rol `DELIVERY` | Enviar mi ubicación (respaldo HTTP / lote sin señal) |

## [Depósito (operador)](35-deposito.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/warehouse/me`](35-deposito.md#get-warehouse-me) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Mi depósito |
| `GET` | [`/warehouse/inventory`](35-deposito.md#get-warehouse-inventory) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Inventario por estante (envío) y próximo paso |
| `GET` | [`/warehouse/discrepancies`](35-deposito.md#get-warehouse-discrepancies) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Faltantes: recogidos que no llegaron y transportes atrasados |
| `POST` | [`/warehouse/receive`](35-deposito.md#post-warehouse-receive) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Recepción manual de un paquete (sin QR) |
| `POST` | [`/warehouse/shipments/{id}/dispatch`](35-deposito.md#post-warehouse-shipments-id-dispatch) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Despachar al transporte interciudad |
| `POST` | [`/warehouse/runs/generate`](35-deposito.md#post-warehouse-runs-generate) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Generar rutas ahora (por zona) |
| `GET` | [`/warehouse/runs`](35-deposito.md#get-warehouse-runs) | JWT y rol `WAREHOUSE_OPERATOR` o `ADMIN` | Rutas del depósito |

## [Verificación de identidad](36-identidad.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/identity/verifications/me`](36-identidad.md#get-identity-verifications-me) | JWT (cualquier rol) | Mis verificaciones de identidad (la última por propósito) |
| `POST` | [`/identity/verifications`](36-identidad.md#post-identity-verifications) | JWT (cualquier rol) | Iniciar verificación (vendedor o repartidor) |
| `PUT` | [`/identity/verifications/{id}/documents/{kind}`](36-identidad.md#put-identity-verifications-id-documents-kind) | JWT (cualquier rol) | Subir foto: CI_FRONT, CI_BACK o SELFIE |
| `POST` | [`/identity/verifications/{id}/submit`](36-identidad.md#post-identity-verifications-id-submit) | JWT (cualquier rol) | Enviar a verificar |

## [Registro de repartidores](37-registro-repartidor.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/delivery/application`](37-registro-repartidor.md#get-delivery-application) | JWT (cualquier rol) | Mi solicitud de repartidor y mi verificación de identidad |
| `PUT` | [`/delivery/application`](37-registro-repartidor.md#put-delivery-application) | JWT (cualquier rol) | Guardar mis datos de repartidor |
| `POST` | [`/delivery/application/submit`](37-registro-repartidor.md#post-delivery-application-submit) | JWT (cualquier rol) | Enviar mi solicitud |

## [Admin: zonas de reparto](38-admin-zonas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/delivery-zones`](38-admin-zonas.md#get-admin-delivery-zones) | JWT y rol `ADMIN` | Zonas de reparto (con cantidad de direcciones y tiendas) |
| `POST` | [`/admin/delivery-zones`](38-admin-zonas.md#post-admin-delivery-zones) | JWT y rol `ADMIN` | Crear zona de reparto |
| `GET` | [`/admin/delivery-zones/{id}`](38-admin-zonas.md#get-admin-delivery-zones-id) | JWT y rol `ADMIN` | Detalle de una zona |
| `PATCH` | [`/admin/delivery-zones/{id}`](38-admin-zonas.md#patch-admin-delivery-zones-id) | JWT y rol `ADMIN` | Editar zona (nombre, código, color, orden, activa) |
| `DELETE` | [`/admin/delivery-zones/{id}`](38-admin-zonas.md#delete-admin-delivery-zones-id) | JWT y rol `ADMIN` | Desactivar zona |

## [Admin: depósitos, rutas y mapa](39-admin-depositos-rutas.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/warehouses`](39-admin-depositos-rutas.md#get-admin-warehouses) | JWT y rol `ADMIN` | Depósitos |
| `POST` | [`/admin/warehouses`](39-admin-depositos-rutas.md#post-admin-warehouses) | JWT y rol `ADMIN` | Crear depósito |
| `GET` | [`/admin/warehouses/{id}`](39-admin-depositos-rutas.md#get-admin-warehouses-id) | JWT y rol `ADMIN` | Detalle de un depósito |
| `PATCH` | [`/admin/warehouses/{id}`](39-admin-depositos-rutas.md#patch-admin-warehouses-id) | JWT y rol `ADMIN` | Editar depósito (ventana de rutas, capacidad, ubicación) |
| `POST` | [`/admin/warehouses/{id}/staff`](39-admin-depositos-rutas.md#post-admin-warehouses-id-staff) | JWT y rol `ADMIN` | Agregar operador al depósito |
| `DELETE` | [`/admin/warehouses/{id}/staff/{staffId}`](39-admin-depositos-rutas.md#delete-admin-warehouses-id-staff-staffid) | JWT y rol `ADMIN` | Quitar operador |
| `GET` | [`/admin/delivery/runs`](39-admin-depositos-rutas.md#get-admin-delivery-runs) | JWT y rol `ADMIN` | Rutas (filtros: depósito, estado, tipo, día) |
| `GET` | [`/admin/delivery/runs/{id}`](39-admin-depositos-rutas.md#get-admin-delivery-runs-id) | JWT y rol `ADMIN` | Detalle de una ruta |
| `PATCH` | [`/admin/delivery/runs/{id}/rider`](39-admin-depositos-rutas.md#patch-admin-delivery-runs-id-rider) | JWT y rol `ADMIN` | Reasignar (o liberar) una ruta que no salió |
| `POST` | [`/admin/delivery/runs/{id}/cancel`](39-admin-depositos-rutas.md#post-admin-delivery-runs-id-cancel) | JWT y rol `ADMIN` | Cancelar una ruta que no salió |
| `GET` | [`/admin/delivery/map`](39-admin-depositos-rutas.md#get-admin-delivery-map) | JWT y rol `ADMIN` | Mapa: repartidores conectados, rutas abiertas y depósitos |

## [Admin: planes y suscripciones](40-admin-planes.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/plans`](40-admin-planes.md#get-admin-plans) | JWT y rol `ADMIN` | Todos los planes (incluye opciones inactivas) |
| `POST` | [`/admin/plans`](40-admin-planes.md#post-admin-plans) | JWT y rol `ADMIN` | Crear plan |
| `GET` | [`/admin/plans/subscriptions`](40-admin-planes.md#get-admin-plans-subscriptions) | JWT y rol `ADMIN` | Suscripciones de las tiendas (filtros: estado, vencen antes de, tienda) |
| `GET` | [`/admin/plans/revenue`](40-admin-planes.md#get-admin-plans-revenue) | JWT y rol `ADMIN` | Ingresos por suscripciones por plan |
| `POST` | [`/admin/plans/sellers/{sellerId}/assign`](40-admin-planes.md#post-admin-plans-sellers-sellerid-assign) | JWT y rol `ADMIN` | Asignar un plan a una tienda |
| `GET` | [`/admin/plans/{id}`](40-admin-planes.md#get-admin-plans-id) | JWT y rol `ADMIN` | Detalle de un plan |
| `PATCH` | [`/admin/plans/{id}`](40-admin-planes.md#patch-admin-plans-id) | JWT y rol `ADMIN` | Editar plan (límites, visibilidad, respaldo, por defecto) |
| `DELETE` | [`/admin/plans/{id}`](40-admin-planes.md#delete-admin-plans-id) | JWT y rol `ADMIN` | Eliminar plan (baja lógica) |
| `POST` | [`/admin/plans/{id}/options`](40-admin-planes.md#post-admin-plans-id-options) | JWT y rol `ADMIN` | Agregar o cambiar la opción de un período |
| `DELETE` | [`/admin/plans/{id}/options/{optionId}`](40-admin-planes.md#delete-admin-plans-id-options-optionid) | JWT y rol `ADMIN` | Desactivar una opción |

## [Admin: identidad y solicitudes de repartidor](41-admin-identidad.md)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/admin/identity/verifications`](41-admin-identidad.md#get-admin-identity-verifications) | JWT y rol `ADMIN` o `SUPPORT` | Verificaciones para revisar (por defecto MANUAL_REVIEW) |
| `GET` | [`/admin/identity/verifications/{id}`](41-admin-identidad.md#get-admin-identity-verifications-id) | JWT y rol `ADMIN` o `SUPPORT` | Detalle para revisar: fotos, CI declarado, OCR, puntajes y el mismo CI en otras cuentas |
| `POST` | [`/admin/identity/verifications/{id}/decision`](41-admin-identidad.md#post-admin-identity-verifications-id-decision) | JWT y rol `ADMIN` | Aprobar o rechazar una verificación |
| `GET` | [`/admin/delivery/applications`](41-admin-identidad.md#get-admin-delivery-applications) | JWT y rol `ADMIN` o `SUPPORT` | Solicitudes de repartidor |
| `POST` | [`/admin/delivery/applications/{id}/approve`](41-admin-identidad.md#post-admin-delivery-applications-id-approve) | JWT y rol `ADMIN` | Aprobar repartidor |
| `PATCH` | [`/admin/delivery/applications/{id}/reject`](41-admin-identidad.md#patch-admin-delivery-applications-id-reject) | JWT y rol `ADMIN` | Pedir cambios o rechazar |

## Otros

- [Esquemas de request y response](esquemas.md)
