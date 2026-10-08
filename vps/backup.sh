#!/usr/bin/env bash
# Backup SQLite database của website META Z (bao gồm WAL/SHM để bản copy nhất quán).
if grep -q $'\r' "$0" 2>/dev/null; then
  sed -i 's/\r$//' "$0"
  exec "$0" "$@"
fi
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="${1:-$(cd "$SCRIPT_DIR/.." && pwd)/data}"
BACKUP_ROOT="${HOME:-/root}/backups/metazvn"
KEEP=14

[[ -d "$DATA_DIR" ]] || { echo "Không thấy thư mục dữ liệu: $DATA_DIR"; exit 1; }
mkdir -p "$BACKUP_ROOT"

TS="$(date +%F-%H%M)"
ARCHIVE="$BACKUP_ROOT/db-$TS.tar.gz"
tar -czf "$ARCHIVE" -C "$DATA_DIR" . 2>/dev/null || {
  # quyền root có thể chặn đọc file của container
  sudo tar -czf "$ARCHIVE" -C "$DATA_DIR" .
}
SIZE="$(du -h "$ARCHIVE" | cut -f1)"
echo "Đã backup: $ARCHIVE ($SIZE)"

ls -1t "$BACKUP_ROOT"/db-*.tar.gz 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r f; do
  rm -f "$f"
  echo "Xóa bản cũ: $f"
done
