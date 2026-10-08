#!/usr/bin/env bash
# Đăng ký cron backup database lúc 03:15 mỗi ngày, giữ 14 bản (xem backup.sh).
if grep -q $'\r' "$0" 2>/dev/null; then
  sed -i 's/\r$//' "$0"
  exec "$0" "$@"
fi
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LINE="15 3 * * * cd $SCRIPT_DIR && ./backup.sh >> $SCRIPT_DIR/backup.log 2>&1"
MARKER="# metazvn-backup"

CURRENT="$(crontab -l 2>/dev/null || true)"
if printf '%s\n' "$CURRENT" | grep -qF "$MARKER"; then
  echo "Cron backup đã tồn tại, không thêm trùng."
  printf '%s\n' "$CURRENT" | grep -F "$MARKER"
  exit 0
fi

printf '%s\n%s %s\n' "$CURRENT" "$LINE" "$MARKER" | sed '/^$/d' | crontab -
echo "Đã thêm cron:"
printf '  %s\n' "$LINE"
echo "Log: $SCRIPT_DIR/backup.log"
