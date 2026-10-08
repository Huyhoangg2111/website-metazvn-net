#!/usr/bin/env bash
# Cài mới website META Z (metazvn.net) trên Ubuntu VPS: Docker + Nginx + TLS.
# Cách dùng: sudo ./install.sh --origin-cert /path/origin.crt /path/origin.key
# Bật mí chống lỗi 526: origin PHẢI có cert hợp lệ, hoặc Cloudflare phải ở Flexible.
if grep -q $'\r' "$0" 2>/dev/null; then
  sed -i 's/\r$//' "$0"
  exec "$0" "$@"
fi
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

SUDO=""
[[ $(id -u) -ne 0 ]] && SUDO="sudo"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DOMAIN="metazvn.net"
TLS_MODE=""
ORIGIN_CRT=""
ORIGIN_KEY=""
CF_TOKEN_FILE=""
SKIP_UPGRADE=0
NO_PAUSE=0
APP_PORT=8080
SSL_DIR="/etc/nginx/ssl/metazvn"
ACME_ROOT="/var/www/letsencrypt"
CONTAINER="metaz-web"

usage() {
  cat <<'EOF'
Cách dùng: sudo ./install.sh <chế độ TLS> [tùy chọn]

Chế độ TLS (bắt buộc chọn 1 — đây là chỗ từng gây lỗi Cloudflare 526):
  --origin-cert CRT KEY   Cloudflare Origin Certificate (KHUYẾN NGHỊ khi DNS đang
                          proxy qua Cloudflare). Tạo ở: Cloudflare > SSL/TLS >
                          Origin Server > Create Certificate (15 năm).
                          Giữ Cloudflare mode = Full (strict).
  --certbot-dns TOKEN     Let's Encrypt DNS-01 qua Cloudflare API token
                          (TOKEN = file chứa "dns_cloudflare_api_token = ...").
                          Cert công khai, tự renew, không phụ thuộc proxy.
  --certbot-http          Let's Encrypt HTTP-01. PHẢI tạm tắt đám mây (DNS only)
                          cho @ và www trước khi chạy, bật lại sau.
  --http-only             Origin chỉ HTTP. Bắt buộc đặt Cloudflare SSL/TLS =
                          Flexible. Chỉ dùng để test, không dùng khi nộp hồ sơ.

Tùy chọn:
  --domain DOMAIN         Mặc định metazvn.net (www tự thêm).
  --app-port PORT         Cổng container trên 127.0.0.1. Mặc định 8080.
  --skip-upgrade          Bỏ apt update/upgrade.
  --no-pause              Không dừng chờ chỉnh .env.
  -h, --help              Hiển trợ giúp.

Sau khi cài: kiểm tra bằng curl http://127.0.0.1:<app-port>/healthz
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --origin-cert)
      TLS_MODE="origin"
      ORIGIN_CRT="${2:?Thiếu đường dẫn cert cho --origin-cert}"
      ORIGIN_KEY="${3:?Thiếu đường dẫn key cho --origin-cert}"
      shift 3
      ;;
    --certbot-dns)
      TLS_MODE="dns"
      CF_TOKEN_FILE="${2:?Thiếu file API token cho --certbot-dns}"
      shift 2
      ;;
    --certbot-http) TLS_MODE="http"; shift ;;
    --http-only) TLS_MODE="none"; shift ;;
    --domain) DOMAIN="${2:?Thiếu giá trị --domain}"; shift 2 ;;
    --app-port) APP_PORT="${2:?Thiếu giá trị --app-port}"; shift 2 ;;
    --skip-upgrade) SKIP_UPGRADE=1; shift ;;
    --no-pause) NO_PAUSE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Tùy chọn không hợp lệ: $1"; usage; exit 1 ;;
  esac
done

if [[ -z "$TLS_MODE" ]]; then
  echo "Lỗi: chưa chọn chế độ TLS. Xem: sudo ./install.sh --help"
  echo "Gợi ý: nếu DNS đang bật đám mây Cloudflare thì dùng --origin-cert."
  exit 1
fi

WWW="www.$DOMAIN"
EMAIL_DOMAIN="$DOMAIN"

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
die() { printf '\n\033[1;31mLỗi: %s\033[0m\n' "$1" >&2; exit 1; }

[[ -f "$APP_DIR/package.json" && -f "$APP_DIR/server.js" ]] ||
  die "Không tìm thấy app ở $APP_DIR — chạy install.sh từ thư mục vps/ của repo đã clone."
grep -q '^ID=ubuntu' /etc/os-release 2>/dev/null || echo "Cảnh báo: không phải Ubuntu, script có thể cần chỉnh."

# --- 0. Sống chung với dự án khác trên cùng VPS ---
log "0/6 Kiểm tra môi trường dùng chung"
port_busy() { $SUDO ss -ltnH "sport = :$1" 2>/dev/null | grep -q .; }

ORIGIN_PORT="$APP_PORT"
while port_busy "$ORIGIN_PORT"; do
  echo "Cổng $ORIGIN_PORT đã có tiến trình khác chiếm -> thử cổng kế tiếp"
  ORIGIN_PORT=$((ORIGIN_PORT + 1))
  [[ $ORIGIN_PORT -gt $((APP_PORT + 20)) ]] && die "Không tìm được cổng trống trong khoảng $APP_PORT..$((APP_PORT + 20))"
done
if [[ "$ORIGIN_PORT" != "$APP_PORT" ]]; then
  echo "Cổng $APP_PORT đã bận -> dùng 127.0.0.1:$ORIGIN_PORT cho container"
  APP_PORT="$ORIGIN_PORT"
fi
echo "--- các container đang chạy (không đụng tới) ---"
docker ps --format '  {{.Names}}  [{{.Image}}]  {{.Ports}}' 2>/dev/null || echo "  (không đọc được docker ps)"

# Trả về tên tiến trình giữ cổng; rỗng nếu không dò được (ss -p cần root).
probe_owner() {
  local p="$1" owner=""
  owner="$($SUDO ss -ltnp "sport = :$p" 2>/dev/null | awk 'BEGIN{FS="\""} /users/{print $2; exit}')" || true
  printf '%s' "$owner"
  return 0
}

BUSY80=0
BUSY443=0
port_busy 80 && BUSY80=1
port_busy 443 && BUSY443=1
OWNER80=""
OWNER443=""
[[ $BUSY80 -eq 1 ]] && OWNER80="$(probe_owner 80)"
[[ $BUSY443 -eq 1 ]] && OWNER443="$(probe_owner 443)"
# 0 = 80/443 trống, cài nginx mới | 1 = nginx đang chạy, chỉ thêm site | 2 = proxy khác, không chạm 80/443
REUSE_NGINX=0
if [[ $BUSY80 -eq 1 || $BUSY443 -eq 1 ]]; then
  echo "Cổng 80/443 đang bận: ${OWNER80:-?} / ${OWNER443:-?}"
  case "${OWNER80}${OWNER443}" in
    *nginx*)
      REUSE_NGINX=1
      echo "-> Là nginx. Thêm site metazvn vào nginx đang chạy, không cài cái mới."
      ;;
    "")
      REUSE_NGINX=2
      echo "-> Không đọc được tên tiến trình (ss -p cần root)."
      echo "   Chạy lại với sudo để dò đúng; tạm thời không đụng 80/443."
      ;;
    *)
      REUSE_NGINX=2
      echo "-> Không phải nginx. Không thể chạy thêm nginx chiếm 80/443."
      echo "   Container vẫn chạy; bạn cần thêm route cho $DOMAIN vào proxy đang có."
      ;;
  esac
fi

# --- 1. Docker ---
log "1/6 Kiểm tra Docker"
if ! command -v docker >/dev/null 2>&1; then
  $SUDO apt-get update -y
  $SUDO apt-get install -y ca-certificates curl git
  $SUDO install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | $SUDO tee /etc/apt/keyrings/docker.asc >/dev/null
  $SUDO chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$($SUDO dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" |
    $SUDO tee /etc/apt/sources.list.d/docker.list >/dev/null
  $SUDO apt-get update -y
  $SUDO apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  $SUDO systemctl enable --now docker
else
  docker --version
fi
docker compose version >/dev/null 2>&1 || die "Thiếu docker compose plugin."

if [[ $SKIP_UPGRADE -eq 0 ]]; then
  $SUDO apt-get update -y -qq || true
  $SUDO apt-get upgrade -y -qq || true
fi

# --- 2. .env production ---
log "2/6 Cấu hình .env"
[[ -x "$SCRIPT_DIR/compose-env.sh" ]] || chmod +x "$SCRIPT_DIR"/*.sh
"$SCRIPT_DIR/compose-env.sh" "$APP_DIR" "$NO_PAUSE" || die "Không tạo được .env"
# shellcheck disable=SC1091
ENV_FILE="$APP_DIR/.env"
env_get() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | tr -d '"\r'; }
GOOGLE_CLIENT_ID="$(env_get GOOGLE_CLIENT_ID)"
MASTER_ADMIN_EMAIL="$(env_get MASTER_ADMIN_EMAIL)"
[[ -n "$GOOGLE_CLIENT_ID" && "$GOOGLE_CLIENT_ID" != "PASTE_"* ]] || die "GOOGLE_CLIENT_ID chưa cấu hình trong $ENV_FILE"
[[ -n "$MASTER_ADMIN_EMAIL" && "$MASTER_ADMIN_EMAIL" != "admin@example.com" ]] || die "MASTER_ADMIN_EMAIL vẫn là giá trị mẫu trong $ENV_FILE"

# docker-compose.yml bind 127.0.0.1:${APP_HOST_PORT:-8080} -> ghi cổng đã chọn vào .env
if grep -q '^APP_HOST_PORT=' "$ENV_FILE"; then
  sed -i -E "s|^APP_HOST_PORT=.*|APP_HOST_PORT=$APP_PORT|" "$ENV_FILE"
else
  printf 'APP_HOST_PORT=%s\n' "$APP_PORT" >> "$ENV_FILE"
fi

# --- 3. Build & chạy container ---
log "3/6 Build và chạy container (cổng nội bộ 127.0.0.1:$APP_PORT)"
mkdir -p "$APP_DIR/data"
cd "$APP_DIR"
# Kiểm file compose trước khi build: lỗi YAML/interpolation lộ ra ngay, không mất thời gian build.
$SUDO docker compose -f docker-compose.yml \
  --env-file "$ENV_FILE" config -q || die "docker-compose không hợp lệ (xem lỗi ở trên)"
$SUDO docker compose -f docker-compose.yml \
  --env-file "$ENV_FILE" up -d --build

# Image chạy bằng appuser non-root, nhưng ./data mount từ host thuộc về root.
# Không chỉnh quyền thì SQLite ghi thất bại im lặng — phải chown theo UID trong container.
APP_UID="$($SUDO docker exec "$CONTAINER" id -u 2>/dev/null || true)"
if [[ -n "$APP_UID" ]]; then
  log "Chỉnh quyền ./data cho UID $APP_UID (appuser trong container)"
  $SUDO chown -R "$APP_UID" "$APP_DIR/data"
  $SUDO docker compose -f docker-compose.yml \
    --env-file "$ENV_FILE" restart
else
  echo "Cảnh báo: không đọc được UID từ container $CONTAINER. Nếu /healthz lỗi quyền ghi,"
  echo "chạy: sudo chown -R \$(sudo docker exec $CONTAINER id -u) $APP_DIR/data && sudo docker restart $CONTAINER"
fi
cd "$SCRIPT_DIR"

# --- 4. Nginx + TLS ---
log "4/6 Nginx + TLS (chế độ: $TLS_MODE)"
if [[ $REUSE_NGINX -eq 0 ]]; then
  $SUDO apt-get install -y -qq nginx rsync
else
  $SUDO apt-get install -y -qq rsync
fi
$SUDO mkdir -p "$ACME_ROOT" "$SSL_DIR"

# VPS không có IPv6 mà khai báo listen [::] thì "nginx -t" fail ngay -> dò trước.
LISTEN_V6_80=""
LISTEN_V6_443=""
if ip -6 route show default >/dev/null 2>&1; then
  LISTEN_V6_80="    listen [::]:80;"
  LISTEN_V6_443="    listen [::]:443 ssl http2;"
  echo "IPv6 khả dụng: bật listen [::]"
else
  echo "Không có default route IPv6: bỏ qua listen [::]"
fi

if [[ "$TLS_MODE" == "dns" ]]; then
  $SUDO apt-get install -y -qq certbot python3-certbot-dns-cloudflare
  [[ -f "$CF_TOKEN_FILE" ]] || die "Không thấy file API token: $CF_TOKEN_FILE"
  $SUDO install -m 600 "$CF_TOKEN_FILE" /etc/letsencrypt/cloudflare-api.ini
  $SUDO certbot certonly --dns-cloudflare \
    --dns-cloudflare-credentials /etc/letsencrypt/cloudflare-api.ini \
    --dns-cloudflare-propagation-seconds 30 \
    -d "$DOMAIN" -d "$WWW" \
    --non-interactive --agree-tos -m "admin@$EMAIL_DOMAIN" --keep-until-expiring ||
    die "Certbot DNS-01 thất bại. Kiểm tra API token có quyền Zone DNS."
  CRT_DIR="$(ls -1d /etc/letsencrypt/live/"$DOMAIN"* 2>/dev/null | tail -1 || true)"
  [[ -n "$CRT_DIR" ]] || die "Không tìm thấy lineage cert cho $DOMAIN trong /etc/letsencrypt/live"
  CRT="$CRT_DIR/fullchain.pem"
  KEY="$CRT_DIR/privkey.pem"
  [[ -f "$CRT" && -f "$KEY" ]] || die "Thiếu $CRT hoặc $KEY"
  echo "Dùng cert: $CRT_DIR"
elif [[ "$TLS_MODE" == "origin" ]]; then
  [[ -f "$ORIGIN_CRT" && -f "$ORIGIN_KEY" ]] || die "Không thấy cert/key: $ORIGIN_CRT $ORIGIN_KEY"
  $SUDO cp "$ORIGIN_CRT" "$SSL_DIR/origin.pem"
  $SUDO cp "$ORIGIN_KEY" "$SSL_DIR/origin.key"
  $SUDO chmod 600 "$SSL_DIR/origin.key"
  CRT="$SSL_DIR/origin.pem"
  KEY="$SSL_DIR/origin.key"
elif [[ "$TLS_MODE" == "http" ]]; then
  $SUDO apt-get install -y -qq certbot python3-certbot-nginx
fi

write_conf() {
  local file="$1" tls="$2"
  if [[ "$tls" == "1" ]]; then
    $SUDO tee "$file" >/dev/null <<EOF
server {
    listen 80;
${LISTEN_V6_80}
    server_name $DOMAIN $WWW;

    location /.well-known/acme-challenge/ { root $ACME_ROOT; }
    location / { return 301 https://\$host\$request_uri; }
}

server {
    listen 443 ssl http2;
${LISTEN_V6_443}
    server_name $DOMAIN $WWW;

    ssl_certificate     $CRT;
    ssl_certificate_key $KEY;
    ssl_protocols TLSv1.2 TLSv1.3;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 75s;
    }
}
EOF
  else
    $SUDO tee "$file" >/dev/null <<EOF
server {
    listen 80;
${LISTEN_V6_80}
    server_name $DOMAIN $WWW;

    location /.well-known/acme-challenge/ { root $ACME_ROOT; }

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
  fi
}

TLS_FLAG=1
# none và http đều chưa có cert lúc viết conf; ở chế độ http, certbot --nginx sẽ tự thêm block 443.
[[ "$TLS_MODE" == "none" ]] && TLS_FLAG=0
[[ "$TLS_MODE" == "http" ]] && TLS_FLAG=0

if [[ $REUSE_NGINX -eq 2 ]]; then
  SNIPPET="$SCRIPT_DIR/nginx-snippet-metazvn.conf"
  write_conf "$SNIPPET" "$TLS_FLAG"
  echo "Cổng 80/443 thuộc proxy khác -> không chạm vào nginx."
  echo "Đã xuất route mẫu: $SNIPPET (dán vào Caddy/Traefik/Apache đang chạy, trỏ về 127.0.0.1:$APP_PORT)"
else
  write_conf /etc/nginx/sites-available/metazvn "$TLS_FLAG"
  $SUDO ln -sf /etc/nginx/sites-available/metazvn /etc/nginx/sites-enabled/metazvn
  # Không xoá sites-enabled/default: dự án khác có thể đang dựa vào nó.
  if ! $SUDO nginx -t; then
    echo "nginx -t lỗi -> gỡ liên kết site metazvn để trả nguyên trạng cho dự án đang chạy."
    $SUDO rm -f /etc/nginx/sites-enabled/metazvn
    $SUDO nginx -t >/dev/null 2>&1 || true
    die "Không thêm được site vào nginx. File vẫn nằm ở /etc/nginx/sites-available/metazvn (chưa bật) để bạn sửa; có thể nginx này đọc conf.d thay vì sites-enabled."
  fi
  $SUDO systemctl enable --now nginx
  $SUDO systemctl reload nginx
fi

if [[ "$TLS_MODE" == "http" && $REUSE_NGINX -ne 2 ]]; then
  $SUDO certbot --nginx -d "$DOMAIN" -d "$WWW" --non-interactive --agree-tos \
    -m "admin@$EMAIL_DOMAIN" --redirect ||
    echo "Cảnh báo: certbot HTTP-01 lỗi. Nếu DNS đang bật đám mây Cloudflare, hãy chuyển @ và www sang DNS only rồi chạy lại: sudo certbot --nginx -d $DOMAIN -d $WWW"
fi

# --- 5. Firewall ---
log "5/6 Firewall"
if command -v ufw >/dev/null 2>&1; then
  $SUDO ufw allow 80/tcp >/dev/null || true
  $SUDO ufw allow 443/tcp >/dev/null || true
  $SUDO ufw status | grep -E 'Status|22/tcp|80/tcp|443/tcp' || true
fi

# --- 6. Nghiệm thu ---
log "6/6 Nghiệm thu"
sleep 2
$SUDO docker compose -f "$APP_DIR/docker-compose.yml" ps || true
echo "--- healthz qua container ---"
curl -s --max-time 10 "http://127.0.0.1:$APP_PORT/healthz" || echo "KHÔNG gọi được container"
echo
echo "--- healthz qua nginx (bypass Cloudflare) ---"
curl -sk --max-time 10 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/healthz" || \
  curl -s --max-time 10 --resolve "$DOMAIN:80:127.0.0.1" "http://$DOMAIN/healthz" || echo "nginx chưa trả lời"
echo
case "$TLS_MODE" in
  origin) CF_MODE="Full (strict) — origin đang dùng Cloudflare Origin Certificate." ;;
  dns)    CF_MODE="Full (strict) — origin đang dùng cert Let's Encrypt (DNS-01)." ;;
  http)   CF_MODE="Full (strict) — origin đang dùng cert Let's Encrypt (HTTP-01)." ;;
  none)   CF_MODE="BẮT BUỘC đặt Flexible — origin không có cert. Nếu để Full/Full (strict), Cloudflare gọi https://origin và nhận cert của dự án khác đang nghe 443 trên cùng máy -> vẫn lỗi 526." ;;
esac

cat <<EOF

================================================================================
Cài xong. Việc còn lại nằm ở Cloudflare (không làm trên VPS):

1. DNS:  @   A  <IP VPS>  Proxied    |    www  A  <IP VPS>  Proxied
2. SSL/TLS mode:  $CF_MODE
3. Kiểm tra cuối (chạy trên máy của bạn, không phải trên VPS):
     curl -I https://$DOMAIN/healthz              → phải 200, không phải 526
     curl -I https://$WWW/healthz                 → phải 200
     curl -I https://$DOMAIN/en/platform-access   → phải 200
4. Google Cloud Console > OAuth > Authorized JavaScript origins:
     https://$DOMAIN
     https://$WWW
5. Backup tự động: sudo ./install-cron-backup.sh
================================================================================
EOF
