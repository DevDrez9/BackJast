# Jast 1.0.6 | Videos de tienda y chat

Las rutas del back se usan sin prefijo. Envía JSON y, cuando haya sesión, `Authorization: Bearer <accessToken>`. Las fechas son cadenas ISO 8601 UTC. Los identificadores son cadenas. Los tipos siguientes describen el JSON, con `?` para campos opcionales. Los GET y DELETE no llevan cuerpo.

## Subida

| Petición | Acceso y cuerpo | Respuesta |
| --- | --- | --- |
| POST /videos/uploads | Dueño habilitado para vender. `{caption?:string, productId?:string, businessId?:string}` o `{}`. Máximo 150 caracteres, referencias de la misma tienda. | 201 Ticket, 314572800 bytes, 30 s |
| POST /chat/sessions/:sessionId/videos/uploads | Participante habilitado, sin cuerpo. Máximo 20 reservas por emisor en la última hora. | 201 Ticket, 83886080 bytes, 15 s |
| PUT al uploadUrl del Ticket | `Authorization: Bearer <token>` del Ticket, `Content-Type: video/*`, archivo binario crudo, sin multipart | 202 `{"status":"PROCESSING"}` de microlive |

```ts
type Ticket = {
  videoId: string, uploadUrl: string, token: string,
  maxBytes: number, maxDurationSec: 30 | 15, expiresAt: string
}
```

El token vence en 30 minutos. El back firma HS256 con LIVES_TOKEN_SECRET y claims sub, videoId, purpose (STORE o CHAT), maxBytes, maxDurationMs, iss=back-market, aud=videos, iat y exp. El origen público es VIDEOS_PUBLIC_URL o, si falta, el origen de LIVES_SERVICE_URL. El enlace de subida termina en `/videos-api/v1/uploads/:videoId`.

El cupo de tienda se comprueba dentro de una transacción después de bloquear SellerProfile con FOR UPDATE. Cuentan UPLOADING de menos de una hora, PROCESSING y READY vigentes. Al llegar a diez se devuelve 409 `{"code":"VIDEO_LIMIT","message":"Ya tienes diez videos activos"}`. Chat devuelve 429 si supera su cuota. Referencias inválidas o texto prohibido dan 400. Sin permiso para vender se devuelve 403. La falta de configuración de videos da 503.

Para consultar el resultado de tienda, busca el videoId en /videos/mine. B2 solo notifica estados finales. El 202 pertenece al PUT y la reserva del back puede seguir en UPLOADING hasta el aviso.

## Lectura e interacciones

```ts
type Video = {
  id: string, caption: string|null, videoUrl: string|null, posterUrl: string|null,
  width: number|null, height: number|null, durationMs: number|null,
  publishedAt: string|null, expiresAt: string|null,
  viewCount: number, likesCount: number, sharesCount: number,
  liked: boolean, isOwner: boolean,
  status: 'UPLOADING'|'PROCESSING'|'READY'|'FAILED',
  seller: {id:string, userId:string, storeName:string, logoUrl:string|null,
           isVerified:boolean, isFollowing:boolean},
  business: {id:string, name:string, color:string, icon:string, logoUrl:string|null}|null,
  product: {id:string, title:string, price:number, imageUrl:string|null}|null
}
type Reason = 'TOO_LONG'|'TOO_BIG'|'INVALID'|'PROCESSING_ERROR'
type PrivateVideo = Video & {failReason:Reason|null}
type Page<T> = {items:T[], nextCursor:string|null}
```

| Petición | Acceso y cuerpo | Respuesta 200 |
| --- | --- | --- |
| GET /videos/mine?cursor= | Sesión del dueño | Page<PrivateVideo>, 10 por página |
| GET /videos/:id | Sesión opcional | Video publicado o 404 |
| GET /stores/:sellerId/videos?cursor= | Sesión opcional | Page<Video>, 10 por página |
| DELETE /videos/:id | Dueño | `{"deleted":true}` |
| POST /videos/:id/view | Sesión opcional, `{watchedMs:number}`, entero de 0 a 2147483647 | `{viewCount:number}` |
| POST /videos/:id/like | Sesión, sin cuerpo | `{liked:true,likesCount:number}` |
| DELETE /videos/:id/like | Sesión | `{liked:false,likesCount:number}` |
| POST /videos/:id/share | Sesión opcional, sin cuerpo | `{sharesCount:number}` |
| GET /admin/videos?cursor= | ADMIN | Page<PrivateVideo>, 50 por página |
| DELETE /admin/videos/:id | ADMIN | `{"deleted":true}` |
| GET /v/:id | Público | HTML con portada y enlace jast://open/v/:id, 404 si no está disponible |

Omite cursor en la primera página. En las listas de videos es el último UUID, con orden descendente por creación e id. Los listados privados incluyen reservas y fallos. El catálogo público solo muestra READY vigentes. El borrado oculta inmediatamente el video y conserva la fila hasta confirmar el borrado remoto. Cada usuario suma una vista y conserva su máximo watchedMs. El dueño no suma. Para invitados se usa Redis SET NX por video y hash de IP y agente de usuario durante siete días. Sin Redis la deduplicación anónima es de mejor esfuerzo. Cada petición de compartir suma uno.

GET /config/share añade `videoUrlTemplate:string|null` con el patrón `/v/{videoId}`. GET /stores/:sellerId cuenta videos publicados y vigentes en videosCount. Devuelve showOnMap y publicLat, publicLng, publicAddress, estos tres a null si el pin está oculto salvo para el dueño. No incluye coordenadas de recojo. GET /stores/wall suma tres puntos por video vigente publicado en los últimos siete días. Conserva los demás pesos y la caché de cinco minutos.

### Reporte

POST /support con sesión y `{entityType:"VIDEO",relatedEntityId:string,reason:string,imageUrls?:string[]}`. El motivo empieza por SPAM, CONTENIDO_INAPROPIADO, FRAUDE, ACOSO u OTRO y admite descripción tras dos puntos. Hasta diez imágenes. Responde 201 con el ticket. Un segundo reporte abierto del mismo usuario da 400 y un video inexistente o vencido da 404.

```ts
type Report = {
  id:string, creatorId:string, supportAgentId:null, entityType:'VIDEO',
  relatedEntityId:string, topic:null, reason:string, status:'OPEN', imageUrls:string[],
  resolutionAction:null, resolutionNote:null, refundedAmount:null, resolvedAt:null,
  reference:null, receiptUrl:null, note:null, createdAt:string, updatedAt:string, deletedAt:null
}
```

## Feed

GET /feed?tab=foryou|following|lives&cursor=&limit= devuelve 200. Por defecto usa foryou y 15, con límite de 1 a 50. following requiere sesión (401). Reenvía nextCursor codificado como parámetro de URL en la misma pestaña y con la misma cuenta. Un cursor vencido o de otra sesión da 400. Termina al recibir null, incluso si alguna página intermedia vino corta por bajas.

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

Las señales son binarias. Un live usa espectadores actuales, cero compartidos y la hora de inicio. Interés usa categorías de favoritos y compras de 90 días, hasta 100 chats de venta concluida y categorías o términos de búsquedas de 30 días. Afinidad usa videos vistos con tiempo positivo o lives vistos más de 60 s en 30 días. Visto corresponde al video ya registrado. Sin sesión solo se usa la primera línea. Se desempata por id y se alternan tipos cuando hay ambos. No se entregan tres consecutivos de una tienda. Si solo quedan videos de esa misma tienda tras dos seguidos, la mezcla se detiene. En lives se usa rankLives y se anexan todos los activos que omitió, sin duplicados.

Los candidatos comunes se comparten 45 s por proceso, incluidas peticiones en curso. El orden queda fijado por 15 minutos en Redis, con respaldo local limitado a 500 sesiones si falla la escritura. Cada página comprueba otra vez el estado LIVE, vigencia, baja, suspensión, plan, identidad exigida, bloqueos en ambos sentidos y seguimiento cuando corresponde. Se hidratan como máximo 3 × limit identificadores en bloque.

| Operaciones de lectura de Prisma por página | Invitado | Sesión |
| --- | ---: | ---: |
| Primera, cachés frías | 7 | 18 |
| Primera, candidatos y señales en caché | 5 | 10 |
| Con cursor | 4 | 7 |

Recuento por código, sin autenticación ni Redis. En cada página hay dos lecturas de visibilidad y dos de contenido, más tres con sesión para likes, seguimientos y recordatorios. Al crear el orden se añade una de tiendas, dos de vistas y compras por chat con sesión, dos de candidatos si están fríos y hasta seis de señales personalizadas si faltan. Prisma puede descomponer las relaciones en varias sentencias SQL por lote. Son cifras de llamadas al cliente, no una medición de sentencias contra PostgreSQL. Ninguna llamada se hace dentro del recorrido de elementos.

## Eventos y ciclo de vida

POST /internal/videos/events recibe JSON firmado con X-Lives-Timestamp (segundos Unix) y X-Lives-Signature (HMAC SHA256 hexadecimal de timestamp, punto y cuerpo crudo con LIVES_SERVICE_SECRET). Responde 200 `{"ok":true}`, 401 si la firma falla o 400 si los datos son inválidos.

```ts
type Event = {videoId:string,purpose:'STORE'|'CHAT'} & (
  {status:'FAILED',reason?:Reason} |
  {status:'READY',videoUrl:string,posterUrl:string,width:number,height:number,
   durationMs:number,sizeBytes:number}
)
```

Se comprueban las dos URLs exactas del origen configurado y la ruta /media/v/:videoId con extensiones .mp4 y .jpg. Solo se admite la primera transición terminal. En tienda READY fija publishedAt y expiresAt siete días después. En chat la transición y el mensaje se escriben en la misma transacción. Un fallo de procesamiento emite al autor `chatVideoFailed {sessionId,videoId,reason}`.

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

La única migración nueva es `prisma/migrations/20261221010000_videos/migration.sql`. Añade VideoStatus, VIDEO a SupportEntityType, StoreVideo, StoreVideoLike, StoreVideoView, ChatVideo y VideoDeletion. La última tabla conserva reintentos incluso sin fila original. Likes y vistas tienen clave compuesta y borrado en cascada.

Cada hora se recogen publicaciones vencidas, FAILED de más de 24 h, subidas y procesamientos de más de 2 h, bajas y pendientes. Al dar de baja una cuenta se inicia también la limpieza de sus archivos y conversaciones. Los mensajes de chat listos se conservan mientras siga vigente la conversación y sus cuentas. DELETE /videos-api/v1/videos/:videoId usa la misma firma con cuerpo vacío. Solo un 204 permite eliminar las filas. Si responde 503 o falla la conexión, se reintenta en la siguiente vuelta. Un aviso huérfano inicia ese borrado y recibe 200.

