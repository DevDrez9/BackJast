# Servidor de pruebas (staging)

Cómo dejar el back listo para probar con el front **con datos de prueba**, igual que en producción. Lo que falta para producción está al final («Para lanzar»).

## 1. `.env` de pruebas

Partir de [`.env.example`](../.env.example). Lo propio de staging:

| Variable | Valor en pruebas | Por qué |
|---|---|---|
| `NODE_ENV` | `staging` | Se comporta como producción, pero permite el seed de cuentas de prueba y `EMAIL_LOG_CONTENT`. **No** usar `production` en pruebas: el seed ignora las cuentas de prueba. |
| `FRONTEND_URL` | Orígenes del front separados por coma | CORS de la API y de Socket.IO. |
| `SWAGGER_ENABLED` | `true` | El front usa `/api/docs`. |
| `STORAGE_PUBLIC_URL` | Dirección pública del servicio de archivos | Si el storage devuelve `http://localhost:3003/uploads/...`, el celular no puede abrir las fotos. |
| `PAYMENT_GATEWAY_URL` | URL **https** de la pasarela (sandbox si existe) | Con `http` la clave de la API viaja sin cifrar. |
| `EMAIL_FROM` | Remitente de un dominio verificado en Resend | Con un dominio sin verificar Resend rechaza el correo (ahora queda en el log como error y la cola reintenta). |
| `EMAIL_LOG_CONTENT` | `true` mientras no haya dominio verificado | Escribe el contenido de cada correo en el log del servidor: ahí se leen los códigos de 6 dígitos (cambio de correo/celular, recuperar contraseña). Se ignora con `NODE_ENV=production`. |
| `ESCROW_CONFIRMATION_HOURS` | `1` (opcional) | Para ver la liberación del pago a la tienda sin esperar 24 h (el cron corre cada 10 min). |
| `QR_ENCRYPTION_KEYS`, `QR_ENCRYPTION_KID`, `IDENTITY_HASH_SECRET`, `VERIFICATION_CODE_SECRET` | Claves propias de staging | Distintas de las de producción. |

> Sin dominio en Resend también se puede usar el remitente de prueba `onboarding@resend.dev`: solo entrega al correo dueño de la cuenta de Resend.

## 2. Base de datos

Base **nueva**:

```bash
npx prisma db push          # o: npm run db:deploy cuando exista la migración inicial
npx prisma generate
```

Base **existente** (la de pruebas actual): correr en orden los SQL de `prisma/sql/` que falten. Todos son idempotentes y no borran datos:

```bash
npm run db:sql -- prisma/sql/2026-10-15-pedidos-front.sql prisma/sql/2026-10-22-payout-fallido.sql
npx prisma generate
```

## 3. Datos de prueba

```bash
# Con NODE_ENV=staging en el .env:
SEED_TEST_ACCOUNTS=true npx prisma db seed
# PowerShell:  $env:SEED_TEST_ACCOUNTS="true"; npx prisma db seed
```

Idempotente. Crea tarifas, categorías con medidas, planes, depósitos (LPZ, SCZ) y estas cuentas (contraseña `Jota12345!` o `SEED_TEST_PASSWORD`):

| Celular | Correo | Rol |
|---|---|---|
| +59170000001 | admin@jota.test | Admin + soporte |
| +59170000002 | comprador@jota.test | Comprador (con direcciones) |
| +59170000003 | tienda@jota.test | Tienda La Paz (productos con tallas, recojo) |
| +59170000004 | encargado@jota.test | Encargado de esa tienda |
| +59170000005 | tienda.scz@jota.test | Tienda Santa Cruz (interciudad) |
| +59170000006 | repartidor.lpz@jota.test | Repartidor PRIORITARIO La Paz |
| +59170000007 | repartidor.elalto@jota.test | Repartidor ESTÁNDAR El Alto |
| +59170000008 | repartidor.scz@jota.test | Repartidor Santa Cruz |
| +59170000009 | deposito@jota.test | Operador de depósito |

Si la búsqueda con texto sale vacía: panel del admin → «Reindexar búsqueda del catálogo» (`POST /products/reindex`).

**Nunca** correr `SEED_TEST_ACCOUNTS=true` contra la base de producción (con `NODE_ENV=production` el seed lo ignora).

## 4. Pasarela y webhook

- El webhook de la pasarela debe apuntar a la URL **pública** del back: `POST /orders/webhook/payment`, firmado con `WEBHOOK_SECRET` (el mismo valor en la pasarela y en el `.env`).
- Para probar en el celular sin pasarela real: el admin puede verificar pagos a mano en `/admin/payment-intents/:id/verify`.

## 5. Datos que carga el admin

Los montos del seed son ejemplos. Antes de probar con usuarios reales, revisar desde el panel:

- Zonas de reparto con color (`/admin/delivery-zones`) y depósitos (`/admin/warehouses`).
- Tarifas de delivery normal/prioritario e interciudad (`/admin/delivery/rates`, `/admin/delivery/intercity-rates`).
- Planes de vendedor (`/admin/plans`) y tarifas de destacados (`/admin/featured/rates`).

## 6. Pago a la tienda (payout) en pruebas

Desde el 2026-10-22 un pago a la tienda que falla **no se reintenta solo** (antes entraba en bucle cada 10 minutos):

| Falla (`payoutFailureCode`) | Qué pasa |
|---|---|
| `NO_BANK_ACCOUNT` | La tienda recibe un aviso; al guardar su cuenta (`PATCH /stores/bank-details`) se envía solo. |
| `REJECTED` (el banco rechazó) | Aviso a la tienda y al admin. Al corregir la cuenta se reintenta con una clave nueva (`payout-<id>-r2`). |
| `GATEWAY_ERROR` (5 intentos fallidos) | Aviso al admin. Reintento manual: `POST /admin/orders/:id/payout/retry` (misma clave: la pasarela no paga dos veces). |

Listado: `GET /admin/orders?payoutFailed=true`.

## Para lanzar (solo producción)

Esto **no** se hace en staging; es lo único que queda para producción:

1. `.env` de producción: `NODE_ENV=production`, `SWAGGER_ENABLED=false`, `EMAIL_LOG_CONTENT=false`, URLs públicas con https, secretos y claves **propios de producción** (no reutilizar los de staging).
2. Base nueva: `npm run db:deploy` (migración inicial) y `npx prisma db seed` **sin** `SEED_TEST_ACCOUNTS`, con `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PHONE` y `SEED_ADMIN_PASSWORD`.
3. Dominio con https, respaldos automáticos de la base y webhook de la pasarela apuntando a producción.
4. Confirmar con la pasarela si el pago a la tienda exige el CI/NIT real del vendedor (hoy se envía `000000`).
5. Cargar zonas, depósitos, tarifas y planes reales desde el panel del admin.
