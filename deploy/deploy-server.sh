#!/bin/bash
# Разворачивает кабинет покупателя на сервере spec-crm-srv (nginx:alpine + edge-nginx).
# Запускать НА СЕРВЕРЕ после того, как статика загружена в /home/s/zakaz-cabinet/site:
#   index.html, assets/, data/order.json, materials/invoice-demo.pdf
#
# Что делает (идемпотентно):
#   1. пишет конфиг nginx приложения в /home/s/zakaz-cabinet/serve/nginx.conf;
#   2. поднимает контейнер zakaz-nginx (nginx:1.27-alpine) в сети crm_default
#      с публикацией только на 127.0.0.1:8098;
#   3. добавляет upstream + server-блок в /opt/edge/nginx/edge.conf (TLS 443);
#   4. добавляет домен в :80-редирект crm-nginx;
#   5. проверяет ответы backend/edge.
set -euo pipefail

APP_DIR=/home/s/zakaz-cabinet
SITE="$APP_DIR/site"
DOMAIN=zakaz.specclaude.duckdns.org
BACKEND_IP=127.0.0.1
BACKEND_PORT=8098
CONTAINER=zakaz-nginx
IMAGE=nginx:1.27-alpine
EDGE=/opt/edge/nginx/edge.conf
CRM=/opt/crm/docker/nginx/nginx.conf

echo "== 1. каталоги"
mkdir -p "$SITE" "$APP_DIR/serve"
test -f "$SITE/index.html" || { echo "нет $SITE/index.html — сначала загрузите статику"; exit 1; }

echo "== 2. nginx.conf приложения"
cat > "$APP_DIR/serve/nginx.conf" <<'NGINX'
server {
    listen 80;
    server_name _;

    root /usr/share/nginx/html;
    index index.html;

    server_tokens off;
    charset utf-8;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;
    gzip_min_length 512;

    location / {
        try_files $uri $uri/ =404;
    }

    location /assets/ {
        add_header Cache-Control "public, max-age=300";
        try_files $uri =404;
    }

    location ~* \.pdf$ {
        add_header Cache-Control "public, max-age=300";
        add_header X-Content-Type-Options "nosniff" always;
        try_files $uri =404;
    }

    location /data/ {
        add_header Cache-Control "no-store";
        add_header X-Content-Type-Options "nosniff" always;
        try_files $uri =404;
    }

    location ~ /\. {
        deny all;
    }
}
NGINX

echo "== 3. контейнер $CONTAINER"
if docker inspect "$CONTAINER" >/dev/null 2>&1; then
  docker rm -f "$CONTAINER" >/dev/null
fi
docker run -d --name "$CONTAINER" --restart unless-stopped \
  --network crm_default \
  -p "$BACKEND_IP:$BACKEND_PORT:80" \
  -v "$SITE:/usr/share/nginx/html:ro" \
  -v "$APP_DIR/serve/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
  --label com.centurylinklabs.watchtower.enable=false \
  "$IMAGE" >/dev/null
sleep 1
docker exec "$CONTAINER" nginx -t
echo "container: $(docker ps --filter name=$CONTAINER --format '{{.Names}} {{.Status}} {{.Ports}}')"

echo "== 4. маршрут в edge (внешний HTTPS)"
if ! grep -q "$DOMAIN" "$EDGE"; then
  cp "$EDGE" "$EDGE.bak.$(date +%Y%m%d-%H%M%S)"
  python3 - "$EDGE" "$DOMAIN" <<'PY'
import sys
path, domain = sys.argv[1:3]
conf = open(path, encoding='utf-8').read()
marker = "upstream sutato_web { server sutato-web-1:8080; }\n"
upstream = "upstream zakaz_cabinet { server zakaz-nginx:80; }\n"
if "upstream zakaz_cabinet" not in conf:
    assert marker in conf, "не найден якорь для upstream"
    conf = conf.replace(marker, marker + upstream, 1)
block = """
# --- Кабинет покупателя (учебный прототип): статика в zakaz-nginx ---
server {
    access_log /var/log/nginx/access.log mt;
    listen 443 ssl;
    http2 on;
    server_name %(domain)s;

    ssl_certificate     /etc/nginx/certs/specclaude.fullchain.crt;
    ssl_certificate_key /etc/nginx/certs/specclaude.key;

    location / {
        proxy_pass http://zakaz_cabinet;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 30s;
    }
}
""" % {"domain": domain}
if "server_name %s;" % domain not in conf:
    conf = conf.rstrip() + "\n" + block
open(path, 'w', encoding='utf-8').write(conf)
print("edge.conf: добавлен upstream и server")
PY
else
  echo "маршрут $DOMAIN уже есть в edge.conf"
fi
docker exec edge-nginx nginx -t
docker exec edge-nginx nginx -s reload

echo "== 5. редирект :80 в crm-nginx (если нужно)"
if ! grep -q "$DOMAIN" "$CRM"; then
  cp "$CRM" "$CRM.bak.$(date +%Y%m%d-%H%M%S)"
  python3 - "$CRM" "$DOMAIN" <<'PY'
import sys
path, domain = sys.argv[1:3]
conf = open(path, encoding='utf-8').read()
old = "                llama.specclaude.duckdns.org;"
assert old in conf, "не найден список server_name для ACME/редиректа"
conf = conf.replace(old, "                llama.specclaude.duckdns.org\n                %s;" % domain, 1)
open(path, 'w', encoding='utf-8').write(conf)
print("crm nginx.conf: домен добавлен в server_name :80")
PY
  docker exec crm-nginx-1 nginx -t
  docker exec crm-nginx-1 nginx -s reload
else
  echo "домен уже есть в crm-nginx"
fi

echo "== 6. проверка"
curl -sS -o /dev/null -w "backend http=%{http_code} type=%{content_type}\n" "http://$BACKEND_IP:$BACKEND_PORT/"
curl -sS -o /dev/null -w "backend pdf http=%{http_code} type=%{content_type} size=%{size_download}\n" "http://$BACKEND_IP:$BACKEND_PORT/materials/invoice-demo.pdf"
curl -sS -k --resolve "$DOMAIN:443:127.0.0.1" -o /dev/null -w "edge https=%{http_code}\n" "https://$DOMAIN/"
echo "готово: https://$DOMAIN/"
