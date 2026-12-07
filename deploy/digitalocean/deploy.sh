#!/usr/bin/env bash
set -euo pipefail

back_repo=/opt/jast/BackJast
image_repo=/opt/jast/ImgeJast
deploy_dir="$back_repo/deploy/digitalocean"
cd "$deploy_dir"

exec 9>"$deploy_dir/.deploy.lock"
flock -n 9 || { echo "Ya hay un despliegue en curso." >&2; exit 1; }

compose=(docker compose --env-file .env.production -f docker-compose.yml)
api_domain=$("${compose[@]}" config --format json |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["services"]["caddy"]["environment"]["API_DOMAIN"])')
if [[ ! "$api_domain" =~ ^([a-zA-Z0-9-]+\.)+[a-zA-Z0-9-]+$ ]]; then
  echo "API_DOMAIN debe ser un nombre DNS sin esquema, puerto ni ruta." >&2
  exit 1
fi

git -C "$back_repo" pull --ff-only
git -C "$image_repo" pull --ff-only
echo "BackJast: $(git -C "$back_repo" rev-parse HEAD)"
echo "ImgeJast: $(git -C "$image_repo" rev-parse HEAD)"

"${compose[@]}" pull caddy redis meilisearch
"${compose[@]}" build
"${compose[@]}" --profile migrate run --rm --no-deps migrate
"${compose[@]}" up -d --wait --wait-timeout 180
# Reabre el archivo montado si git pull reemplazó el Caddyfile.
"${compose[@]}" up -d --no-deps --force-recreate caddy

for (( attempt=1; attempt<=60; attempt++ )); do
  if curl -fsS --max-time 5 "https://$api_domain/health"; then
    printf '\nDespliegue verificado en https://%s/health\n' "$api_domain"
    docker image prune -f --filter until=168h
    exit 0
  fi
  sleep 3
done

"${compose[@]}" ps
echo "No se pudo verificar https://$api_domain/health." >&2
exit 1
