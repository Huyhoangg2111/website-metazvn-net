#!/usr/bin/env bash
# Tạo .env production cho website META Z nếu chưa có. Không ghi đè file đã tồn tại.
# Cách dùng: ./compose-env.sh <thu-muc-app> [no-pause]
if grep -q $'\r' "$0" 2>/dev/null; then
  sed -i 's/\r$//' "$0"
  exec "$0" "$@"
fi
set -euo pipefail

APP_DIR="${1:?Thiếu đường dẫn thư mục app}"
NO_PAUSE="${2:-0}"
ENV_FILE="$APP_DIR/.env"

if [[ -f "$ENV_FILE" ]]; then
  echo "Giữ nguyên $ENV_FILE (đã tồn tại)."
  exit 0
fi

SECRET="$(openssl rand -hex 32)"
cat > "$ENV_FILE" <<EOF
NODE_ENV=production
PORT=80
GOOGLE_CLIENT_ID=PASTE_YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com
JWT_SECRET=$SECRET
MASTER_ADMIN_EMAIL=admin@example.com
ALLOWED_ORIGINS=https://metazvn.net,https://www.metazvn.net
TRUST_PROXY=1
DATABASE_PATH=/app/data/database.db
EOF
chmod 600 "$ENV_FILE"
echo "Đã tạo $ENV_FILE (JWT_SECRET tự sinh 64 ký tự hex, không hiển thị ra màn hình)."
echo "Bắt buộc sửa trước khi chạy: GOOGLE_CLIENT_ID và MASTER_ADMIN_EMAIL."

if [[ "$NO_PAUSE" != "1" && -t 0 ]]; then
  echo
  read -r -p "Mở $ENV_FILE bằng nano để điền? [Y/n] " ans
  case "${ans:-Y}" in
    [Yy]*) nano "$ENV_FILE" ;;
  esac
fi
