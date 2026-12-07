# Jast en un Droplet de DigitalOcean

BackJast, ImgeJast, Redis y Meilisearch comparten un Droplet de 2 vCPU y 4 GB. Caddy termina TLS y publica los puertos 80 y 443. PostgreSQL está en Managed Databases y los archivos en Spaces. Mantén una sola instancia de BackJast para que los crons se ejecuten una vez.

## 1. Crear el Droplet y preparar Ubuntu

1. Crea un Droplet Ubuntu 24.04 en NYC3, en la VPC del futuro clúster PostgreSQL. Elige 2 vCPU, 4 GB y autenticación con llave SSH. Configura un firewall de DigitalOcean que permita 22/TCP desde tus IP de administración y 80/TCP, 443/TCP y 443/UDP desde Internet.
2. Entra por SSH con un usuario con sudo y acceso de lectura a los dos repositorios. Ejecuta el script desde un checkout provisional o una copia del script en el Droplet. Instala Docker y Compose, configura UFW y actualizaciones de seguridad, y habilita 2 GiB de swap en un Droplet nuevo.

   ```bash
   sudo bash setup-droplet.sh
   sudo usermod -aG docker "$(id -un)"
   ```

3. Vuelve a iniciar sesión para aplicar el grupo `docker`, que otorga acceso equivalente a root. Clona los dos repositorios. Usa la rama de despliegue de ImgeJast que incluya su Dockerfile y excluya sus archivos de entorno del contexto de compilación.

   ```bash
   cd /opt/jast
   git clone --branch feat/compra-por-chat URL_DEL_REPO_BACKJAST BackJast
   git clone --branch RAMA_DE_IMGEJAST URL_DEL_REPO_IMGEJAST ImgeJast
   ```

   Compose construye ImgeJast desde `../../../ImgeJast`. Si usas un registro, sustituye `image: jast-imgejast:local` por la referencia de la imagen publicada, elimina su bloque `build` y agrega `imgejast` al comando `pull` del script.

## 2. Preparar PostgreSQL, Spaces y DNS

1. Crea Managed PostgreSQL en NYC, preferiblemente en la misma región y VPC que el Droplet. En **Trusted Sources**, agrega únicamente el Droplet. Crea la base y un usuario que pueda aplicar migraciones en su esquema. Copia la URI de conexión directa, preferiblemente el endpoint VPC, y conserva `sslmode=require`. Usa el puerto indicado por el clúster y codifica los caracteres reservados de la contraseña en la URI. El pool de la aplicación empieza con 10 conexiones. [Configuración y límites de Managed PostgreSQL](https://docs.digitalocean.com/products/databases/postgresql/details/limits/)
2. Crea un Space en NYC3 con listado restringido. Habilita el CDN y crea una llave de Spaces limitada a ese bucket, con permisos para leer, escribir y borrar objetos. Configura `S3_ENDPOINT=https://nyc3.digitaloceanspaces.com` y usa el endpoint CDN `https://BUCKET.nyc3.cdn.digitaloceanspaces.com` tanto en `S3_PUBLIC_URL` como en `STORAGE_PUBLIC_URL`. [Configuración de SDK S3](https://docs.digitalocean.com/products/spaces/reference/aws-sdks/) · [Habilitar CDN](https://docs.digitalocean.com/products/spaces/how-to/enable-cdn/)
3. Crea un registro DNS **A** para el dominio de la API que apunte a la IPv4 pública del Droplet. Usa DNS directo para que el cliente se conecte a Caddy, que sustituye las cabeceras de reenvío y obtiene el certificado HTTPS automáticamente. Publica un AAAA solo si el Droplet también atiende tráfico por esa IPv6.

Antes de abrir cargas a usuarios, verifica con la versión desplegada de ImgeJast que un archivo de catálogo se pueda leer desde la URL del CDN y que un documento privado requiera autorización. La revisión de ImgeJast inspeccionada genera una URL de CDN y sube objetos sin indicar ACL, y todavía no consume `PRIVATE_URL_SECRET`. La versión de producción debe implementar y verificar ambos modos de acceso. Mantén privados los documentos sensibles.

### Migraciones de base de datos

- **Base nueva.** `npx prisma migrate deploy --config prisma7.config.ts` aplica todas las migraciones en orden.
- **Base existente creada con `db push`.** Si el esquema ya contiene los cambios de la migración inicial, ejecuta primero `npx prisma migrate resolve --applied 20261002000000_init --config prisma7.config.ts`. Si `SaleOffer` ya tiene la columna `size`, ejecuta también `npx prisma migrate resolve --applied 20261123180000_sale_offer_size --config prisma7.config.ts`. Luego ejecuta el despliegue.

## 3. Completar las variables y desplegar

```bash
cd /opt/jast/BackJast/deploy/digitalocean
umask 077
cp -n .env.production.example .env.production
cp -n imgejast.env.example imgejast.env
chmod 600 .env.production imgejast.env
```

- En `.env.production`, configura `API_DOMAIN` como nombre DNS sin esquema, `FRONTEND_URL` con los orígenes web admitidos y `PUBLIC_WEB_URL` con la URL pública que sirve las rutas para compartir. Completa PostgreSQL, la pasarela real, Resend y las integraciones que uses.
- Genera secretos independientes con `openssl rand -hex 32`. Para la clave QR usa el formato `k1:<hex>`. Coordina `WEBHOOK_SECRET` con la pasarela. Conserva los secretos entre despliegues para mantener acceso a datos cifrados y sesiones.
- Usa el mismo valor en `STORAGE_SERVICE_API_KEY` y `API_KEY`. Completa las credenciales de Spaces en `imgejast.env`. `MEILISEARCH_API_KEY` configura la clave maestra de Meilisearch y autentica al back. Redis usa la misma `REDIS_PASSWORD` en clientes y servidor.

```bash
docker compose --env-file .env.production config --quiet
bash deploy.sh
```

El script actualiza los dos repositorios con avance rápido, construye las imágenes y ejecuta `prisma migrate deploy` una vez. Si la migración falla, se detiene antes de recrear servicios. Después levanta el stack y espera a que responda `https://API_DOMAIN/health`. La limpieza elimina imágenes sin etiqueta de más de siete días. Conserva fuera del servidor los SHA de los dos repositorios que imprime el script para identificar una versión recuperable.

## 4. Verificar y operar

```bash
cd /opt/jast/BackJast/deploy/digitalocean
dc() { docker compose --env-file .env.production "$@"; }
dc ps
dc logs --tail=100 back imgejast meilisearch redis caddy
curl -fsS https://api.tu-dominio.com/health/live
curl -fsS https://api.tu-dominio.com/health
docker stats --no-stream
```

`/health/live` verifica el proceso. `/health` verifica PostgreSQL y Redis y puede devolver HTTP 200 con `status: degraded` mientras Meilisearch reindexa. Verifica que la búsqueda recupere un producto conocido y prueba una subida desde la aplicación. Para seguir el arranque usa `dc logs -f --tail=100 back`. Ante errores de memoria o disco, revisa `docker stats`, `free -h`, `df -h` y los logs antes de ampliar límites. Redis conserva las colas mediante AOF y rechaza escrituras al llegar a su límite en vez de desalojar claves.

Para actualizar, ejecuta `bash deploy.sh` desde el mismo directorio. Revisa las migraciones antes de la actualización. Durante la sustitución de contenedores puede haber un corte breve. Docker publica los puertos de Compose directamente y puede saltarse las reglas de UFW para puertos publicados. Mantén solo Caddy con `ports` y conserva el firewall de DigitalOcean.

## 5. Rollback

Si el esquema actual es compatible con la versión anterior, recupera los SHA registrados y reconstruye sin volver a ejecutar el script de despliegue. Cuando vayas a desplegar una corrección, vuelve a las ramas de despliegue en ambos repositorios antes de ejecutar el script.

```bash
git -C /opt/jast/BackJast switch --detach SHA_BACK_ESTABLE
git -C /opt/jast/ImgeJast switch --detach SHA_IMGE_ESTABLE
cd /opt/jast/BackJast/deploy/digitalocean
docker compose --env-file .env.production build
docker compose --env-file .env.production up -d --wait --wait-timeout 180
docker compose --env-file .env.production up -d --no-deps --force-recreate caddy
curl -fsS https://api.tu-dominio.com/health
```

Si la versión estable precede a estos archivos de Compose, conserva una copia operativa del directorio de despliegue en la misma ruta relativa antes de cambiar de revisión. Si una migración rompió la compatibilidad, prepara una corrección de esquema o restaura PostgreSQL a un punto anterior con la API detenida. Evalúa las escrituras posteriores al punto elegido antes del cambio. Prisma `migrate deploy` aplica migraciones pendientes y no revierte el esquema.

## 6. Backup y restauración

- **PostgreSQL.** Verifica los backups de Managed Databases y registra la hora UTC antes de migrar. Para recuperar, detén el back para cortar escrituras y restaura a un clúster nuevo desde el panel. Vuelve a agregar únicamente el Droplet a Trusted Sources. Configura la nueva `DATABASE_URL`, conserva el clúster original para reconciliar datos posteriores y levanta una versión compatible con el esquema restaurado. Verifica `/health` y datos clave antes de reabrir la API. [Restaurar Managed PostgreSQL](https://docs.digitalocean.com/products/databases/postgresql/how-to/restore-from-backups/)
- **Spaces.** Mantén copias externas con un cliente S3 que preserve las rutas, los metadatos y el control de acceso. Prueba la restauración a un bucket separado y verifica que los enlaces públicos y privados funcionen. Para recuperar el bucket original, restaura las claves de objeto originales. Si se cambia el bucket, conserva el dominio público o migra las URLs ya guardadas.
- **Redis.** Para una copia coherente del AOF, detén primero el back y luego Redis. Respalda el volumen `jast_redis-data` completo, incluido el directorio del AOF multiparte. Para restaurar, carga el contenido en el volumen de Redis con el servicio detenido, conserva permisos y arranca Redis antes que el back. Revisa las colas y reconcilia trabajos con PostgreSQL antes de reanudar productores.
- **Meilisearch.** Conserva el volumen `jast_meili-data` si necesitas recuperar rápidamente el índice con la misma versión. Si se pierde el volumen, usa un índice vacío y deja que BackJast lo reconstruya desde PostgreSQL. Comprueba el recuento de documentos en `/health`.
- **Configuración.** Guarda copias cifradas de los dos archivos de entorno y de las credenciales fuera del Droplet. Conserva `jast_caddy-data` si puedes para recuperar certificados. En un Droplet nuevo, replica el layout, restaura archivos y volúmenes, autoriza la IP en PostgreSQL y actualiza DNS. Evita `docker compose down -v` durante operaciones normales.

## 7. Conectar el servidor de lives

Despliega lives en su propio servidor con TLS y un dominio accesible por la API y los clientes. En `.env.production`, configura `LIVES_SERVICE_URL=https://lives-api.tu-dominio.com` para las peticiones HTTP firmadas y `LIVES_PUBLIC_WS_URL=wss://lives-api.tu-dominio.com` para el WebSocket que usa la aplicación. Comparte `LIVES_SERVICE_SECRET` para el HMAC en ambas direcciones y `LIVES_TOKEN_SECRET` para los JWT de espectadores y publicadores. Configura el servidor de lives para que devuelva eventos a `https://API_DOMAIN/internal/lives/...` y sincroniza los relojes de ambos servidores.

Ejecuta `bash deploy.sh` tras cambiar la configuración. Comprueba que una tienda pueda iniciar un live, que un espectador pueda conectarse por WebSocket y que el back acepte los callbacks firmados. El contrato de rutas y firma está en [docs/lives-microservicio.md](../../docs/lives-microservicio.md).
