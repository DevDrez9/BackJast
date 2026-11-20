# 04 · Hallazgos y correcciones

Al documentar el backend (2026-09-30) se detectaron bugs y huecos que afectaban al frontend. **Todos los puntos H-01 a H-13 están corregidos** en el código, cubiertos por tests unitarios y reflejados en Swagger. Este documento queda como registro de qué cambió y qué tiene que saber el front.

## Resumen de cambios

| # | Problema | Corrección | Impacto para el front |
|---|---|---|---|
| H-01 | `GET /products` respondía **500 siempre** sin MeiliSearch (`orderBy` con un objeto de dos claves, Prisma exige array). | `orderBy: [{ isFeatured: 'desc' }, { id: 'asc' }]`. Test que verifica la forma del `orderBy`. | El catálogo funciona. |
| H-02 | El **checkout del carrito** marcaba cada ítem como fallido aunque creaba la orden (notificación con el id de BuyerProfile → FK), devolvía stock de más y dejaba el ítem en el carrito. | Notificación al `userId` real y fuera del bloque de rollback; el rollback solo ocurre si el stock se reservó y la orden **no** llegó a crearse. Además, cada orden del carrito queda ligada al chat (igual que la compra directa). | `POST /cart/checkout` usable. |
| H-03 | La **auto-disputa a los 14 días** dejaba órdenes `DISPUTED` sin ticket (fondos congelados). | Disputa + ticket en una sola transacción, con el `userId` del comprador. `resolve-dispute` crea el ticket si falta, así que las órdenes que ya quedaron trabadas se pueden resolver. | — |
| H-04 | Notificaciones perdidas (cambios de envío, recepción confirmada, payouts, disputa al vendedor, auto-disputa). | Todas usan el `userId` correcto. | Llegan las notificaciones (y sus emails). |
| H-05 | Datos sensibles en respuestas: `GET /orders/:id` y `GET /cart` traían el SellerProfile completo (URL de la foto del carnet, CI y banco cifrados); `delete-account` y los endpoints admin de usuario devolvían `passwordHash` y `twoFactorSecret`; `export-data` devolvía el secreto 2FA. | `select` explícitos. `GET /orders/:id` trae datos públicos del vendedor, el contacto del comprador (email, celular, foto) para coordinar la entrega y el contacto del courier. `delete-account` responde `{ message }`. | Revisar el tipo de `product.seller`, `buyer` y `courier` en Swagger. |
| H-06 | La tienda no se podía editar → ranking de tiendas siempre vacío. | `PATCH /stores/profile` (nombre único, logo, banner, categoría/subcategoría, departamento, ciudad) y `GET /stores/:sellerId` (perfil público con rating y productos activos). | Pantallas "Editar mi tienda" y "Página de tienda". |
| H-07 | El vendedor no veía ni podía reactivar sus productos; "eliminar" borraba imágenes de un producto que solo quedaba pausado. | `GET /products/mine` (todos los estados), `PATCH /products/:id/status` (ACTIVE/PAUSED, reactivar valida KYC, banco y cupo del plan). `DELETE /products/:id` ahora es baja definitiva (soft delete + cancela ofertas + lo quita de carritos). `GET /products?sellerId=`. | Pausar = `PATCH …/status`; eliminar = `DELETE`. |
| H-08 | No existía `GET /users/me`. | `GET /users/me` y `PATCH /users/me` (foto y preferencias). Los cambios de rol invalidan la caché de sesión. | Usar `/users/me` en vez de `export-data`. |
| H-09 | Faltaban endpoints. | `GET /stores/subscription/plans`, `GET /stores/couriers`, `GET /support/my-tickets`, `POST /orders/:id/cancel`, `POST /auth/2fa/disable`, paginación opcional en `my-purchases`, `my-sales`, `my-deliveries` y `support/tickets` (+ filtros). | Ver Swagger. |
| H-10 | Entradas sin validar daban 500. | DTOs nuevos: `DisputeOrderDto`, `ListMessagesQueryDto`, `SetFeaturedDto`, `TwoFactorTokenDto`, `ForgotPasswordDto`, `ResetPasswordDto` (misma regla de contraseña que el registro). `strikes/reset` responde 404. | Esos endpoints ahora responden **400 con `message: string[]`** ante datos inválidos, y rechazan campos de más. |
| H-11 | Reglas faltantes. | No se puede comprar (ni agregar al carrito) un producto propio; el carrito valida stock contra la cantidad acumulada; `TIENDA` exige sucursal **del vendedor** y `DELIVERY`/`DEPARTAMENTAL`/`PAQUETERIA` exigen dirección y ciudad (en compra directa y carrito); listados de órdenes ordenados por fecha de creación. | Validar en el form de checkout. |
| H-12 | Cuentas no activas obtenían token; la cuenta eliminada no liberaba el celular. | El login rechaza cuentas no activas con 401 `Tu cuenta está suspendida o fue eliminada. Contacta a soporte.` (después de validar la contraseña). `delete-account` renombra email y celular, pausa productos, cancela ofertas y vacía el carrito. | Mostrar ese mensaje en el login. |
| H-13 | KYC en `MANUAL_REVIEW` invisible para el admin; regenerar 2FA dejaba inservible la app autenticadora. | `GET /admin/kyc-pending` incluye `PENDING` y `MANUAL_REVIEW` (filtro `?status=`). `2fa/generate` con 2FA activo responde 400; para cambiarlo, `2fa/disable` primero. | — |
| Infra | `npm run start:prod` no arrancaba; varios specs con errores de tipos; tests que no corrían en Node < 24.9. | `tsconfig.build.json` compila solo `src/` → `dist/main.js`. Specs corregidos (y uno que validaba el comportamiento con bug). Stubs CommonJS para `@nestjs/cache-manager` y `meilisearch` en los tests. | — |

## Nuevo comportamiento de pagos a tener en cuenta

- **Pago tardío:** si la pasarela confirma un pago cuando el QR ya venció, el backend **recupera la compra** si pasaron menos de `LATE_PAYMENT_RECOVERY_HOURS` (48 h) y los productos siguen disponibles; si no (o si el comprador había cancelado el QR) **devuelve el dinero** con `POST /refund/create`, registrando `LATE_PAYMENT_RECOVERED` / `LATE_PAYMENT_REFUNDED` / `LATE_PAYMENT_REFUND_FAILED`. Si el webhook nunca llega, el usuario reporta su último QR vencido y un admin lo verifica a mano (ver `05-delivery-y-nuevas-funciones.md` §11). Idempotente por referencia de pago.
- **Cancelar orden no pagada:** `POST /orders/:id/cancel` (solo `AWAITING_QR`).

## Tests

29 suites y 313 tests, todos en verde. Nuevos casos sobre el flujo de pagos y retención: checkout de carrito (notificación, rollback solo cuando corresponde, sucursal por vendedor, compra propia, stock acumulado), compra directa (reglas de entrega), cancelación, pago tardío con devolución idempotente, webhooks de payout, auto-disputa transaccional y resolución de disputas sin ticket.

## Pendiente (no bloquea)

- **Zonas de cobertura de couriers:** el modelo existe (`CourierCoverageZone`) y `GET /stores/couriers` las devuelve, pero no hay endpoint para que el courier las cargue.
- **Datos históricos:** si en la base ya hubo checkouts de carrito con el bug H-02, algunos productos pueden tener `stockAvailable` inflado. Revisar a mano los productos vendidos por carrito antes del fix (el cron diario solo corrige `stockReserved`).
- **Login vs registro:** el login acepta contraseñas de 6+ caracteres y el registro exige 8+ con complejidad (inofensivo).
