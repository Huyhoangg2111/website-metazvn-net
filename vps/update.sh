#!/usr/bin/env bash
# Cập nhật website META Z từ git rồi build lại container. Không đụng dự án khác.
#   ./update.sh              git pull + backup + rebuild
#   ./update.sh --no-pull    chỉ rebuild (đã tự kéo code)
#   ./update.sh --no-backup  bỏ qua bước backup lần này
if grep -q $'\r' "$0" 2>/dev/null; then
  sed -i 's/\r$//' "$0"
  exec "$0" "$@"
fi
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SUDO=""
[[ $(id -u) -ne 0 ]] && SUDO="sudo"
PULL=1
SKIP_BACKUP=0

for a in "$@"; do
  case "$a" in
    --no-pull) PULL=0 ;;
    --no-backup) SKIP_BACKUP=1 ;;
    -h|--help) echo "Cách dùng: ./update.sh [--no-pull] [--no-backup]"; exit 0 ;;
    *) echo "Tùy chọn không hợp lệ: $a"; exit 1 ;;
  esac
done

[[ -f "$APP_DIR/.env" ]] || { echo "Thiếu $APP_DIR/.env — chạy ./install.sh trước."; exit 1; }
[[ -f "$APP_DIR/docker-compose.yml" ]] || { echo "Không thấy docker-compose.yml ở $APP_DIR"; exit 1; }

cd "$APP_DIR"
if [[ $PULL -eq 1 ]]; then
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "--- git pull ---"
    git pull --ff-only
  else
    echo "Không phải git repo -> bỏ qua bước pull."
  fi
fi

if [[ $SKIP_BACKUP -eq 0 && -x "$SCRIPT_DIR/backup.sh" ]]; then
  "$SCRIPT_DIR/backup.sh" || echo "Cảnh báo: backup lỗi, vẫn tiếp tục."
fi

# Cổng nội bộ có thể đã được install.sh đổi khi 8080 bận -> đọc lại từ overlay.
APP_PORT="$(grep -oE '127\.0\.0\.1:[0-9]+' "$SCRIPT_DIR/docker-compose.prod.yml" | head -1 | cut -d: -f2)"
APP_PORT="${APP_PORT:-8080}"

$SUDO docker compose -f docker-compose.yml -f "$SCRIPT_DIR/docker-compose.prod.yml" \
  --env-file "$APP_DIR/.env" up -d --build

# ./data mount từ host, còn container chạy user non-root -> giữ quyền đúng.
APP_UID="$($SUDO docker exec metaz-web id -u 2>/dev/null || true)"
if [[ -n "$APP_UID" ]] && [[ "$($SUDO stat -c '%u' "$APP_DIR/data" 2>/dev/null || echo -1)" != "$APP_UID" ]]; then
  $SUDO chown -R "$APP_UID" "$APP_DIR/data"
  $SUDO docker compose -f docker-compose.yml -f "$SCRIPT_DIR/docker-compose.prod.yml" \
    --env-file "$APP_DIR/.env" restart
fi

echo "--- chờ /healthz ---"
for _ in $(seq 1 25); do
  if curl -s --max-time 3 "http://127.0.0.1:$APP_PORT/healthz" | grep -q '"ok":true'; then
    echo "OK: {\"ok\":true}"
    git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null | sed 's/^/commit đang chạy: /' || true
    exit 0
  fi
  sleep 1
done
echo "Lỗi: /healthz chưa ok. Xem: sudo docker logs metaz-web --tail 50"
exit 1
