# Jast 1.0.8 | Videos y chat

Las rutas del back se usan sin prefijo. Envía JSON y, cuando haya sesión, `Authorization: Bearer <accessToken>`. Las fechas son cadenas ISO 8601 UTC. Los identificadores son cadenas. Los tipos siguientes describen el JSON, con `?` para campos opcionales. Los GET y DELETE no llevan cuerpo.

## Subida

| Petición | Acceso y cuerpo | Respuesta |
| --- | --- | --- |
| GET /videos/limits | Sesión | `{authorType, maxActive, activeCount, maxDurationSec, maxBytes, days:7}` |
| POST /videos/uploads | Sesión. `{caption?:string, productId?:string, businessId?:string}` o `{}`. Las referencias deben pertenecer a la tienda. | 201 Ticket |
| POST /admin/videos/uploads | ADMIN. `{caption?:string}` o `{}`. | 201 Ticket |
| POST /chat/sessions/:sessionId/videos/uploads | Participante habilitado, sin cuerpo. Máximo 20 reservas por emisor en la última hora. | 201 Ticket, 83886080 bytes, 15 s |
| PUT al uploadUrl del Ticket | `Authorization: Bearer <token>` del Ticket, `Content-Type: video/*`, archivo binario crudo, sin multipart | 202 `{"status":"PROCESSING"}` de microlive |

```ts
type Ticket = {
  videoId: string, uploadUrl: string, token: string,
  maxBytes: number, maxDurationSec: 180 | 60 | 15, expiresAt: string
}
```

El token vence en 30 minutos. El back firma HS256 con LIVES_TOKEN_SECRET y claims sub, videoId, purpose (STORE o CHAT), maxBytes, maxDurationMs, iss=back-market, aud=videos, iat y exp. El origen público es VIDEOS_PUBLIC_URL o, si falta, el origen de LIVES_SERVICE_URL. El enlace de subida termina en `/videos-api/v1/uploads/:videoId`.

| Autor | Cupo activo | Duración | Bytes máximos |
| --- | ---: | ---: | ---: |
| SELLER, cuenta con tienda | 10 por tienda | 180 s | 629145600 |
| BUYER, cuenta sin tienda | 3 por cuenta | 60 s | 314572800 |
| ADMIN, cuenta oficial de Jast | 20 en total | 180 s | 629145600 |

Cuentan las reservas UPLOADING de menos de una hora, los videos PROCESSING y los READY vigentes. Al alcanzar el cupo, el back devuelve 409 con el número correspondiente, por ejemplo `{"code":"VIDEO_LIMIT","message":"Ya tienes 3 videos activos. Borra uno para subir otro."}`. Las tiendas requieren permiso para vender y están sujetas a la política de identidad. Para compradores basta una cuenta activa. Etiquetar desde una cuenta sin tienda da 400 con «Solo las tiendas pueden etiquetar productos o negocios». El límite de texto es 150 caracteres y se aplica el filtro de contenido a todos los autores. Chat devuelve 429 si supera su cuota. La falta de configuración de videos da 503.

Busca el videoId en `/videos/mine` o, para publicaciones oficiales, en `/admin/videos?author=ADMIN`. El servicio de video solo notifica estados finales. El 202 pertenece al PUT y la reserva del back puede seguir en UPLOADING hasta el aviso.

## Lectura e interacciones

```ts
type Video = {
  id: string, caption: string|null, videoUrl: string|null, posterUrl: string|null,
  width: number|null, height: number|null, durationMs: number|null,
  publishedAt: string|null, expiresAt: string|null,
  viewCount: number, likesCount: number, sharesCount: number, commentsCount: number,
  liked: boolean, isOwner: boolean,
  status: 'UPLOADING'|'PROCESSING'|'READY'|'FAILED',
  authorType: 'SELLER'|'BUYER'|'ADMIN',
  author: {userId:string|null, name:string, avatarUrl:string|null, isFollowing:boolean},
  seller: {id:string, userId:string, storeName:string, logoUrl:string|null,
           isVerified:boolean, isFollowing:boolean}|null,
  business: {id:string, name:string, color:string, icon:string, logoUrl:string|null}|null,
  product: {id:string, title:string, price:number, imageUrl:string|null}|null
}
type Reason = 'TOO_LONG'|'TOO_BIG'|'INVALID'|'PROCESSING_ERROR'
type PrivateVideo = Video & {failReason:Reason|null}
type Page<T> = {items:T[], nextCursor:string|null}
```

| Petición | Acceso y cuerpo | Respuesta 200 |
| --- | --- | --- |
| GET /videos/mine?cursor= | Sesión del dueño | Page<PrivateVideo>, 10 por página, incluye tienda y comprador |
| GET /videos/:id?authors=all | Sesión opcional, `authors` opcional | Video publicado o 404 |
| GET /stores/:sellerId/videos?cursor= | Sesión opcional | Page<Video>, 10 por página |
| DELETE /videos/:id | Dueño | `{"deleted":true}` |
| POST /videos/:id/view | Sesión opcional, `{watchedMs:number}`, entero de 0 a 2147483647 | `{viewCount:number}` |
| POST /videos/:id/like | Sesión, sin cuerpo | `{liked:true,likesCount:number}` |
| DELETE /videos/:id/like | Sesión | `{liked:false,likesCount:number}` |
| POST /videos/:id/share | Sesión opcional, sin cuerpo | `{sharesCount:number}` |
| GET /admin/videos?author=ADMIN\|SELLER\|BUYER&cursor= | ADMIN, `author` opcional | Page<PrivateVideo>, 50 por página |
| DELETE /admin/videos/:id | ADMIN | `{"deleted":true}` |
| GET /v/:id | Público | HTML con portada y enlace jast://open/v/:id, 404 si no está disponible |

Omite cursor en la primera página. En las listas de videos es el último UUID, con orden descendente por creación e id. Los listados privados incluyen reservas y fallos. El catálogo público solo muestra READY vigentes. El borrado oculta inmediatamente el video y conserva la fila hasta confirmar el borrado remoto. Cada usuario suma una vista y conserva su máximo watchedMs. El dueño no suma. Para invitados se usa Redis SET NX por video y hash de IP y agente de usuario durante siete días. Sin Redis la deduplicación anónima es de mejor esfuerzo. Cada petición de compartir suma uno.

SELLER muestra al dueño con el nombre y el logo de la tienda, y usa el mismo `isFollowing` que `seller`. BUYER muestra el nombre y la foto usados en chat y lives, y `isFollowing` indica si la sesión sigue a la persona. ADMIN muestra `{userId:null, name:'Jast', avatarUrl:null, isFollowing:false}`. Para BUYER y ADMIN, `seller` es `null`. Los videos de compradores requieren un autor activo y sin baja. Con sesión se aplican los bloqueos en ambos sentidos. Estas reglas también se aplican a las interacciones, los reportes y la página de compartir. En el detalle, si se omite `authors=all`, un video visible de comprador o admin devuelve 404 «Actualiza Jast para ver este video».

GET /config/share añade `videoUrlTemplate:string|null` con el patrón `/v/{videoId}`. GET /stores/:sellerId cuenta videos publicados y vigentes en videosCount. Devuelve showOnMap y publicLat, publicLng, publicAddress, estos tres a null si el pin está oculto salvo para el dueño. No incluye coordenadas de recojo. GET /stores/wall suma tres puntos por video vigente publicado en los últimos siete días. Conserva los demás pesos y la caché de cinco minutos.

### Comentarios y perfiles de autores

| Petición | Acceso y cuerpo | Respuesta |
| --- | --- | --- |
| GET /videos/:id/comments?cursor= | Sesión opcional | 200 Page<Comment>, hasta 20 por página |
| POST /videos/:id/comments | Sesión, `{text:string}` de 1 a 200 caracteres | 201 Comment |
| DELETE /videos/:id/comments/:commentId | Sesión del autor del comentario, dueño del video o ADMIN | 200 `{"deleted":true}` |
| GET /videos/authors/:userId | Sesión opcional | 200 AuthorProfile |
| GET /videos/authors/:userId/videos?cursor= | Sesión opcional | 200 Page<Video>, hasta 10 videos BUYER publicados y vigentes |

```ts
type PublicAuthor = {userId:string, name:string, avatarUrl:string|null, sellerId:string|null, isFollowing:boolean}
type Comment = {
  id:string, text:string, createdAt:string, author:PublicAuthor,
  isMine:boolean, isCreator:boolean, canDelete:boolean
}
type AuthorProfile = PublicAuthor & {videosCount:number, followersCount:number}
```

Los comentarios van del más nuevo al más antiguo, con desempate por ID descendente. Reenvía `nextCursor` tal como llega. El cursor codifica la fecha y el ID, y sigue siendo válido si se borra el comentario que marcaba el final de la página. La lista oculta comentarios de cuentas suspendidas, eliminadas y bloqueadas en ambos sentidos. `commentsCount` es el total almacenado de comentarios del video y puede superar lo visible para una sesión. `isCreator` indica que el comentario es del dueño del video y siempre vale `false` en videos oficiales. `canDelete` corresponde a los permisos de la sesión actual.

Para listar o publicar comentarios, el video debe estar disponible para quien consulta. El hilo de un video oficial también aplica el bloqueo con el titular de la cuenta que lo publicó. Publicar devuelve 400 si el texto queda vacío al sanearse o incluye celular, enlace o malas palabras. El límite es de diez comentarios por usuario en una ventana de 60 segundos, compartido entre todos los videos. Superarlo devuelve 429. Si el control de frecuencia está indisponible, publicar devuelve 503. El dueño puede borrar comentarios de un video vencido mientras exista la fila. Borrar sin permiso devuelve 403 y un comentario que no pertenece a ese video devuelve 404.

Una tienda activa aporta `name`, `avatarUrl` y `sellerId`. Con `sellerId` la app abre la tienda y `videosCount` cuenta sus publicaciones vigentes. En un perfil comprador, `videosCount` cuenta sus videos BUYER publicados y vigentes. Los perfiles de cuentas inexistentes, suspendidas, eliminadas o bloqueadas devuelven 404. Los DTO públicos solo exponen los campos indicados. Seguir está disponible únicamente para tiendas.

La migración `20261226020000_video_comments` relaciona los comentarios con videos y usuarios mediante borrado en cascada. La baja de cuenta también borra sus comentarios en la misma transacción.

### Seguir a personas

| Ruta | Acceso | Respuesta |
| --- | --- | --- |
| POST /users/:id/follow | Sesión | 201 `{isFollowing:true, followersCount:number}` |
| DELETE /users/:id/follow | Sesión | 200 `{isFollowing:false, followersCount:number}` |

Usa el `User.id` de la persona. Ambas operaciones son idempotentes y admiten 60 solicitudes por minuto por IP en cada ruta. La cuenta propia devuelve 400. Si el destinatario tiene tienda, devuelve 400 «Esta cuenta tiene tienda. Sigue a la tienda.». Las tiendas se siguen mediante `/stores/:sellerId/follow`. Una cuenta invisible, suspendida, eliminada o bloqueada en cualquier sentido devuelve 404.

En comentarios y perfiles de autor, `isFollowing` se refiere a la tienda cuando `sellerId` tiene valor, o a la persona cuando no tiene tienda. El perfil devuelve `followersCount` de la misma entidad. `GET /lives/:id/participants/:userId` devuelve `isFollowing` y `followersCount` al nivel del participante cuando no muestra tienda. La ruta `GET /lives/:id/users/:userId` devuelve el mismo perfil. Sin sesión, el seguimiento siempre vale `false`.

La migración `20261226030000_user_follows` guarda una fila por par de cuentas. El conteo de seguidores de una persona incluye solo cuentas activas. Si la persona abre una tienda, su seguimiento personal deja de aplicarse y la tienda requiere su propio seguimiento. Bloquear borra el seguimiento personal entre ambas cuentas y la baja de cuenta borra todos sus seguimientos entrantes y salientes.

### Reporte

POST /support con sesión y `{entityType:"VIDEO",relatedEntityId:string,reason:string,imageUrls?:string[]}`. El motivo empieza por SPAM, CONTENIDO_INAPROPIADO, FRAUDE, ACOSO u OTRO y admite descripción tras dos puntos. Hasta diez imágenes. Responde 201 con el ticket. Un segundo reporte abierto del mismo usuario da 400 y un video inexistente o vencido da 404.

En el listado de soporte, `related.title` contiene el caption y, para videos sin tienda, `related.sellerId` y `related.storeName` son `null`.

```ts
type Report = {
  id:string, creatorId:string, supportAgentId:null, entityType:'VIDEO',
  relatedEntityId:string, topic:null, reason:string, status:'OPEN', imageUrls:string[],
  resolutionAction:null, resolutionNote:null, refundedAmount:null, resolvedAt:null,
  reference:null, receiptUrl:null, note:null, createdAt:string, updatedAt:string, deletedAt:null
}
```

### Enlace público para compartir el perfil

`GET /u/:userId` sirve una página HTML con el perfil de videos. Si la persona tiene una tienda visible, muestra la página de la tienda y abre su enlace en Jast.
Con `enabled: true`, `GET /config/share` devuelve `userUrlTemplate` como `${baseUrl}/u/{userId}`. Sustituye `{userId}` por el identificador de la persona. Con `enabled: false`, la plantilla es `null`.

## Feed

GET /feed?tab=foryou|following|lives&cursor=&limit=&authors=all devuelve 200. Por defecto usa foryou y 15, con límite de 1 a 50. Sin `authors=all` los videos son de tienda. `foryou` con `authors=all` mezcla videos de tienda, compradores y Jast. `following` requiere sesión (401) y muestra tiendas seguidas. Con `authors=all` también incluye videos de compradores seguidos que todavía no tienen tienda. Reenvía nextCursor codificado como parámetro de URL con la misma pestaña, cuenta y modalidad de `authors`. Un cursor vencido o incompatible da 400. Termina al recibir null, incluso si alguna página intermedia vino corta por bajas.

```ts
type Feed = Page<{type:'VIDEO',video:Video}|{type:'LIVE',live:Live}>
type Live = {
  id:string, title:string, description:string|null, coverUrl:string|null,
  status:'LIVE', tags:string[], category:{id:string,name:string}|null,
  scheduledAt:string|null, startedAt:string|null, endedAt:string|null,
  viewerCount:number, likesCount:number, productsCount:number,
  replayUrl:string|null, scheduleId:string|null,
  isFollowing?:boolean, isReminded?:boolean,
  store:{id:string,storeName:string,logoUrl:string|null,bannerUrl:string|null,
         followersCount:number,city:string|null}
}
```

En foryou y following la puntuación es

```text
(4 + log2(1 + vistas + 3 × likes + 5 × compartidos)) / (1 + horas / 24)
+ 6 × seguida + 4 × interés + 3 × afinidad - 12 × visto
```

Las señales son binarias. Un live usa espectadores actuales, cero compartidos y la hora de inicio. Interés usa categorías de favoritos y compras de 90 días, hasta 100 chats de venta concluida y categorías o términos de búsquedas de 30 días. Afinidad usa videos vistos con tiempo positivo o lives vistos más de 60 s en 30 días. Visto corresponde al video ya registrado. Sin sesión solo se usa la primera línea. En `foryou`, se intercalan bloques de tres a cinco videos con lives cuando hay ambos. Después de dos publicaciones seguidas del mismo dueño, se elige otro dueño si hay alternativas. Para la mezcla, el dueño es la tienda o la cuenta autora. En `following` se alternan los tipos y se aplica un máximo de dos seguidos del mismo dueño. En `lives` se usa rankLives y se anexan todos los activos que omitió, sin duplicados.

Los candidatos comunes se comparten 45 s por proceso, incluidas peticiones en curso. El orden queda fijado por 15 minutos en Redis, con respaldo local limitado a 500 sesiones si falla la escritura. Cada página comprueba otra vez el estado LIVE, vigencia, baja, suspensión, plan, identidad exigida, bloqueos en ambos sentidos y seguimiento cuando corresponde. Se hidratan como máximo 3 × limit identificadores en bloque.

| Operaciones de lectura de Prisma por página | Invitado | Sesión |
| --- | ---: | ---: |
| Primera, cachés frías | 7 | 18 |
| Primera, candidatos y señales en caché | 5 | 10 |
| Con cursor | 4 | 7 |

Recuento por código para la modalidad de tiendas, sin autenticación ni Redis. Con `authors=all` la primera página añade una consulta para elegir los videos elegibles de compradores y, en `foryou`, de Jast. Para una sesión, cada página con videos BUYER consulta el seguimiento de sus autores por lote. Prisma puede descomponer las relaciones en varias sentencias SQL por lote.

## Eventos y ciclo de vida

POST /internal/videos/events recibe JSON firmado con X-Lives-Timestamp (segundos Unix) y X-Lives-Signature (HMAC SHA256 hexadecimal de timestamp, punto y cuerpo crudo con LIVES_SERVICE_SECRET). Responde 200 `{"ok":true}`, 401 si la firma falla o 400 si los datos son inválidos.

```ts
type Event = {videoId:string,purpose:'STORE'|'CHAT'} & (
  {status:'FAILED',reason?:Reason} |
  {status:'READY',videoUrl:string,posterUrl:string,width:number,height:number,
   durationMs:number,sizeBytes:number}
)
```

Se comprueban las dos URLs exactas del origen configurado y la ruta /media/v/:videoId con extensiones .mp4 y .jpg. La duración admite 500 ms de tolerancia sobre el límite del autor registrado. Solo se admite la primera transición terminal. Al publicar en el feed, READY fija publishedAt y expiresAt siete días después. En chat la transición y el mensaje se escriben en la misma transacción. Un fallo de procesamiento emite al autor `chatVideoFailed {sessionId,videoId,reason}`.

El envío usa newMessage en la sala y storeMessage si compra o inboxMessage si responde la tienda, con el aviso habitual al destinatario desconectado. El historial y lastMessage mantienen el texto legible en clientes anteriores.

```ts
type ChatMessage = {
  id:string, chatSessionId:string, senderId:string, kind:'BUYER'|'SELLER'|'STAFF',
  content:'Video: <videoUrl>', flaggedByFilter:false, responseTimeSec:number|null,
  createdAt:string, showDisclaimer:false,
  meta:{type:'video',videoId:string,url:string,posterUrl:string,width:number,height:number,durationMs:number},
  chatSession:{
    buyer:{userId:string,user:{displayName:string|null,profilePictureUrl:string|null}},
    seller:{userId:string,storeName:string,logoUrl:string|null}
  }
}
```

showDisclaimer se añade al envío. El historial conserva el mensaje persistido y la bandeja usa content, kind, createdAt, senderId y meta.

`prisma/migrations/20261221010000_videos/migration.sql` creó las tablas de videos. `prisma/migrations/20261226000000_open_videos/migration.sql` añade los tipos de autor y conserva los videos existentes como SELLER. VideoDeletion conserva reintentos incluso sin fila original. Likes y vistas tienen clave compuesta y borrado en cascada.

Cada hora se recogen publicaciones vencidas, FAILED de más de 24 h, subidas y procesamientos de más de 2 h, bajas y pendientes. Al dar de baja una cuenta se inicia también la limpieza de sus archivos y conversaciones. Los mensajes de chat listos se conservan mientras siga vigente la conversación y sus cuentas. DELETE /videos-api/v1/videos/:videoId usa la misma firma con cuerpo vacío. Solo un 204 permite eliminar las filas. Si responde 503 o falla la conexión, se reintenta en la siguiente vuelta. Un aviso huérfano inicia ese borrado y recibe 200.

