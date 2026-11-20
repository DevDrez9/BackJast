# Cambios del lanzamiento: cobertura, suscripción, tarifas, flota y lives

Fecha: 19-11-2026 (noche). Va después de `correcciones-2026-11-19-noche.md`.

Este documento explica qué cambió en el back para el lanzamiento, qué tiene que ajustar el front y en qué orden aplicar todo. La especificación del microservicio de lives está aparte, en **`docs/lives-microservicio.md`**.

---

## 0. Pasos para aplicar, en orden

1. **Respaldo de la base:** `pg_dump`.
2. **Estructura:** `psql "$DATABASE_URL" -f prisma/sql/2026-11-19-lanzamiento-lives.sql`.
   - Es idempotente: se puede correr dos veces.
   - Agrega `COINS` al enum de pagos, las columnas nuevas y las tablas de lives, monedas y regalos.
3. **Datos del lanzamiento:** `psql "$DATABASE_URL" -f prisma/sql/2026-11-19-lanzamiento-datos.sql`. Hace tres cosas:
   - **Planes:** deja el plan **TIENDA** a 60 Bs por mes con 0% de comisión y **SIN_SUSCRIPCION** como plan por defecto, que no vende. Oculta los planes viejos.
   - **Prueba gratis:** da 3 meses gratis a las tiendas que no tienen suscripción.
   - **Tarifas:** domicilio 15 Bs y prioritario 30 Bs en La Paz, Cochabamba y Santa Cruz. En el resto no hay prioritario.
4. **Regenerar el cliente de Prisma:** `npx prisma generate`. Es obligatorio: sin esto el back no compila, porque usa los modelos nuevos.
5. Reiniciar el back: `npx pm2 restart ecosystem.config.js`.
6. **El día del lanzamiento:** `POST /admin/plans/launch-trial?restart=true`. Con `restart=true` reinicia los 3 meses desde ese día, para que nadie pierda días de prueba entre esta instalación y el lanzamiento.
7. En el panel de admin:
   - **Depósito de Cochabamba:** crearlo con sus coordenadas. Sin depósito activo, Cochabamba se trata como «sin delivery» (ver la §1).
   - **Turnos por ciudad (§4):** 1 de recojo todo el día, 1 de entrega con 2 repartidores y uno de motos prioritarias.
   - **Regalos y paquetes de monedas:** precio en monedas, imagen y % de la plataforma (§5).
   - **Valor de la moneda:** si no se define, una moneda vale 0,10 Bs.
8. Cuando esté el microservicio de lives, completar en `.env` las variables `LIVES_SERVICE_URL`, `LIVES_SERVICE_SECRET`, `LIVES_TOKEN_SECRET` y `LIVES_PUBLIC_WS_URL`. Mientras tanto, los lives se pueden programar pero «Empezar» responde 503.

`.env.example` tiene todas las variables nuevas, con su explicación.

---

## 1. Cobertura: delivery solo en La Paz, Cochabamba y Santa Cruz

**Regla:** una ciudad «tiene delivery» si tiene un **depósito activo**. Hoy son La Paz (con El Alto), Santa Cruz y Cochabamba, cuando se cree su depósito. Abrir otra ciudad no requiere código: basta con crear el depósito.

### En las ciudades con delivery

No cambia nada: entrega a domicilio a 15 Bs, prioritario a 30 Bs, zona y pin en el mapa.

### En las demás ciudades

- Solo se **compra**. No se puede tener tienda ni publicar productos ahí:
  - `PATCH /stores/me` y `POST /products` responden 400 con el mensaje «Por ahora las tiendas solo pueden estar en La Paz, Santa Cruz y Cochabamba donde hay delivery…».
  - Las tiendas y productos que ya existían en esas ciudades **no se tocaron**. Hay que revisarlos a mano.
- El envío va **a la ciudad** y el comprador lo **recoge en la transportadora asociada**.

### Cambios para el front

**Direcciones** (`POST /users/me/addresses` y `PATCH /users/me/addresses/:id`):

- En las ciudades con delivery siguen siendo obligatorios `zoneId`, `lat` y `lng`.
- En las demás ciudades se envían `department` y `city` (sin zona ni pin).
- Mensajes de error:
  - «En tu ciudad hay delivery a domicilio: elige tu zona y marca tu ubicación en el mapa»
  - «Elige tu zona (ciudades con delivery) o tu departamento y ciudad (envío a la transportadora)»
  - «Marca tu ubicación en el mapa»
- Cada dirección trae `deliveryMode`: `HOME` o `CARRIER_PICKUP`. El aviso «Actualiza esta dirección» (`needsUpdate`) solo aplica a las de tipo `HOME`.

**Cotización y checkout:**

- Cada envío trae `carrierPickup: boolean` y `deliveryMode`: `HOME`, `PRIORITY` o `CARRIER_PICKUP`.
- Con `CARRIER_PICKUP` conviene mostrar «Recoges en la oficina de la transportadora en tu ciudad».
- En esas ciudades no hay prioritario.

**Seguimiento** (envíos `carrierPickup`):

- Cuando el admin marca la llegada (`POST /admin/delivery/shipments/:id/arrived` con `{ carrierOffice: "Trans Copacabana, Av. …" }`), el comprador recibe una notificación con la dirección de la oficina. El envío trae `carrierOffice`.
- Agregar el botón **«Ya lo recogí»**, que llama a `POST /shipments/:id/collected` (solo el comprador y solo en `AT_DEST_CITY`). Pasa el envío a DELIVERED y empiezan a correr las 24 h para reclamar.
- El admin también puede marcarlo con `POST /admin/delivery/shipments/:id/collected { note }`.
- Si nadie lo confirma ni reclama, se da por recogido a los **5 días** (`CARRIER_PICKUP_AUTO_CONFIRM_DAYS`).

---

## 2. Suscripción: 3 meses gratis y después 60 Bs por mes

- Hay **un solo plan: TIENDA**, a 60 Bs por mes.
  - **0% de comisión** por venta, sin límite de ventas y sin plan anual.
  - Las opciones anuales o trimestrales quedaron inactivas.
- **Tienda nueva:** recibe automáticamente 3 meses gratis al registrarse. Es una suscripción ACTIVE de 0 Bs con la nota «Prueba gratis de lanzamiento».
  - `LAUNCH_TRIAL_UNTIL=YYYY-MM-DD` corta la promoción para las tiendas nuevas. Si está vacío, la prueba se da siempre.
- **Al terminar la prueba:**
  - Hay avisos de renovación 7 días y 1 día antes, y después un período de gracia.
  - Si no paga los 60 Bs, la tienda pasa a **«Sin suscripción»** y **deja de vender**:
    - sus productos salen del catálogo y de la búsqueda (en su página siguen, con `purchasable: false` y `unavailableReason: "STORE_NO_SUBSCRIPTION"`);
    - el checkout responde «La tienda X no tiene su suscripción activa: por ahora no puede vender.».
- **Para el front:**
  - Mostrar en la tienda el estado de la suscripción (`GET /stores/me/subscription`): días de prueba restantes y botón «Pagar 60 Bs».
  - Agregar el caso `STORE_NO_SUBSCRIPTION` donde hoy se maneja `STORE_SALES_LIMIT`.
- Las suscripciones pagadas de los planes viejos siguen hasta su vencimiento y ya no cobran comisión (snapshot en 0).

---

## 3. Tarifas

| | La Paz / Cochabamba / Santa Cruz | Otras ciudades |
|---|---|---|
| A domicilio | **15 Bs** | No hay. Se recoge en la transportadora. |
| Prioritario | **30 Bs** | No hay |
| Interciudad | 15 Bs del recojo en la tienda, más la tarifa interciudad que cargue el admin (`IntercityRate.shippingFee`) | Igual: recojo más la tarifa de la transportadora, sin el último tramo a domicilio |

---

## 4. Flota por ciudad: 1 vehículo recoge y 2 entregan, con motos aparte

- **Recojo «todo el día»:** un turno PICKUP nuevo, `repeatEveryMinutes`, hace que el turno vuelva a generar rutas cada N minutos mientras dura.
  - Toma los pedidos que las tiendas dejaron listos desde la vuelta anterior y se los asigna al vehículo del turno, que va de las tiendas al depósito.
  - La primera vuelta es a la hora de siempre (15 min antes del inicio).
  - No genera vueltas en los últimos 15 min del turno.
  - Ejemplo: turno de 08:00 a 18:00 con `repeatEveryMinutes: 60`.
- **Entrega con 2 vehículos:** el turno DELIVERY arma **como mínimo una ruta por repartidor**. Si todo entraba en una sola ruta, el segundo vehículo quedaba sin trabajo; ahora la zona más cargada se parte. Las rutas van del depósito a los domicilios.
- **Prioritario:** sigue aparte. La moto recoge en la tienda y la lleva directo al comprador (sin depósito), y se asigna sola a la moto libre más cercana.
- **Para el front (panel admin de turnos):** campo opcional «Repetir cada (min)» (`repeatEveryMinutes`, de 15 a 480) en los turnos PICKUP y DELIVERY. La respuesta trae `repeatEveryMinutes` y `lastGeneratedAt`.
- El seed de staging trae esta flota armada para las 3 ciudades, con los repartidores `reparto1/2.*@jota.test`, `recojo.cbb@jota.test` y `moto.*@jota.test`.

---

## 5. Lives (back listo, falta el microservicio)

La documentación completa está en `docs/lives-microservicio.md`: arquitectura, seguridad, API, WebSocket, eventos, flujos, variables y checklist.

- **Todas las tiendas** pueden hacer lives, sin plan ni límite. Si la tienda no tiene suscripción, el live se ve pero la compra se bloquea con el mensaje de siempre.
- **Catálogo del live:**
  - `PUT /lives/:id/products` con productos de la tienda y **precio de live** opcional, que debe ser menor al normal.
  - `POST /lives/:id/pin` fija un producto en pantalla.
- **Compra en el live:**
  - `POST /orders` con `liveId`, por el checkout normal: **mismo stock**, retención del pago y logística.
  - El precio de live solo vale mientras el live está EN VIVO.
  - La orden queda con `liveId`.
  - La sala recibe al instante el stock nuevo (`product.stock`).
- **Regalos con monedas prepagadas:**
  - **Recarga:** `GET /coins/packages`, luego `POST /coins/purchase` para obtener el QR. Al pagarse llega `coins.credited` por el socket del back. Si el QR ya había vencido cuando entró el pago, las monedas se acreditan igual.
  - **Regalar:** `POST /lives/:id/gifts { giftTypeId, quantity, clientRequestId }`. Descuenta las monedas de forma atómica, y reintentar con el mismo `clientRequestId` no descuenta dos veces.
  - **Definición:** el admin define cada regalo (precio en monedas, imagen, animación y **% de la plataforma**) y el valor en Bs de una moneda. El reparto en Bs queda congelado en cada regalo enviado.
  - **Pago a las tiendas:** los lunes a las 09:00 se paga a cada tienda lo de sus regalos de hace más de 72 h, si suman al menos 20 Bs. Va por la misma pasarela de payouts, con la clave `giftpayout-<id>`.
  - **Para la tienda:** `GET /lives/me/earnings`.
- **Comentarios y likes:** los maneja el microservicio por WebSocket, con el mismo filtro del chat: sin teléfonos, enlaces ni pagos por fuera. El back recibe los totales.
- **Recomendaciones:** `GET /lives/recommended?interests=zapatillas,polera`.
  - El front manda las **últimas búsquedas** del usuario, que guarda en el dispositivo.
  - El back suma las categorías de sus favoritos y compras.
  - Primero aparecen los lives que coinciden y después los más vistos.

---

## 6. Respuesta: ¿cada producto tiene su stock?

**Sí, ya estaba definido.** Así funciona:

- `Product.stockAvailable` es lo que se puede vender y `Product.stockReserved` lo que está apartado en QR sin pagar.
- **Checkout:** reserva stock con una operación atómica que no deja vender de más con compras simultáneas.
- **Pago:** consume lo reservado.
- **QR vencido o cancelado:** devuelve lo reservado al stock.
- **Lives:** usan **el mismo stock**. No hay un stock aparte para el live.

**Ojo con las tallas:** todas las tallas de un producto **comparten un solo stock**. Por ejemplo, 10 poleras entre S, M y L, sin saber cuántas hay de cada talla.

Existe el modelo `ProductVariant`, con su propio stock por variante, pero **no se usa** en ningún flujo. Si se necesita stock por talla o color, ese modelo es la base, pero hay que conectarlo al checkout, al carrito y al panel. Es un cambio mediano y conviene decidirlo antes del lanzamiento.

---

## 7. Observaciones (para decidir)

1. **Ciudades sin delivery:** el comprador paga el recojo (15 Bs) más la tarifa interciudad.
   - La tarifa interciudad (`IntercityRate`) es **por par de departamentos**, no por ciudad. Hay que cargar una por cada departamento destino, con la tarifa de la transportadora.
   - También hace falta una para el **mismo departamento**: por ejemplo, LA_PAZ → LA_PAZ para una tienda de La Paz y un comprador en Viacha o Caranavi.
   - Sin tarifa, el checkout responde que no hay tarifa para esa ruta.
2. **Tiendas existentes fuera de las 3 ciudades:** no se bloquearon automáticamente. Revisarlas y decidir si se ocultan.
3. **Monedas:**
   - No se devuelven en dinero; solo hay ajustes del admin con nota (`POST /admin/lives/coins/adjust`). Conviene ponerlo en los **términos y condiciones**.
   - Revisar con contabilidad cómo se facturan la recarga y el % de la plataforma, y si las ganancias por regalos de las tiendas tienen alguna implicancia impositiva.
4. **Valor de la moneda:** con 0,10 Bs, un paquete de 100 monedas a 10 Bs vale lo mismo que paga la tienda. Con bonos («550 por 50 Bs»), la plataforma absorbe el bono: cuando la tienda recibe un regalo hecho con monedas de bono, eso sale del % de la plataforma. Por eso el % por defecto sugerido es 30%.
5. **Retención de 72 h** en los regalos antes de pagarlos: da margen ante pagos con QR disputados o fraude. Se puede bajar con `GIFT_PAYOUT_HOLD_HOURS`.
6. **Proveedor de video:** se recomienda LiveKit (WebRTC, 1 a 2 s de latencia, ideal para vender en vivo) autoalojado o en la nube. La alternativa barata es RTMP→HLS (5 a 10 s de latencia). Esto define el costo mensual del servidor de medios: el ancho de banda de salida es el gasto principal.
7. **Moderación:** la tienda puede silenciar o expulsar (`POST /lives/:id/moderation`) y el admin puede cortar un live (`POST /admin/lives/:id/end`). Los reportes de comentarios llegan al log; en una fase 2 se pueden convertir en tickets.
8. **«Seguir tienda»:** no existe en la app. Avisar a los seguidores cuando una tienda empieza un live requiere ese modelo. Hoy se cubre con los lives programados y las recomendaciones.
9. **Compra desde el carrito con precio de live:** solo está en «comprar ahora» (`POST /orders`), que es lo natural en un live. Si se quiere en el carrito, se agrega `liveId` a cada ítem del carrito.

---

## 8. Archivos

**Nuevos:**

- `prisma/sql/2026-11-19-lanzamiento-lives.sql` y `prisma/sql/2026-11-19-lanzamiento-datos.sql`
- `src/plans/launch-trial.util.ts`
- `src/delivery/coverage.util.ts`
- `src/delivery/carrier-pickup.{service,controller}.ts` y `src/delivery/dto/carrier-pickup.dto.ts`
- `src/lives/*`: módulo, servicios, controladores, DTOs, utilidades y specs
- `docs/lives-microservicio.md` y este documento

**Modificados:**

- Prisma: `prisma/schema.prisma`, `seed.ts`, `seed-large.ts`
- Planes: `commission.util`, `sales-limit.util`, `subscriptions.service`, `plans.controller`
- Usuarios, tiendas y productos: `users.service`, `stores.service`, `products.service`, y las direcciones (`address.dto`, `addresses.service`)
- Órdenes: `checkout.service`, `orders.service`, `orders.module`, `create-order.dto`
- Delivery:
  - `delivery-pricing`, `delivery-admin` (controlador y servicio), `delivery.module`, `shipment-state`
  - turnos: `shifts.service`, `shifts.dto`
  - rutas: `route-planner.service`
- Configuración: `app.module`, `production-readiness`, `.env.example`

**Pruebas nuevas o ajustadas:**

- plan del lanzamiento;
- recojo repetido;
- retiro en la transportadora;
- monedas, regalos y pagos de regalos;
- firmas, tokens y recomendaciones;
- direcciones sin zona;
- límite de ventas y «sin suscripción»;
- revisión de configuración de producción.
