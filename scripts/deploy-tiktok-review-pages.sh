#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="${METAZ_APP_DIR:-/opt/metaz-web}"
ARCHIVE="${REVIEWER_PAGE_ARCHIVE:?REVIEWER_PAGE_ARCHIVE is required}"
RELEASE_SHA="${RELEASE_SHA:?RELEASE_SHA is required}"
BACKUP_DIR="${METAZ_REVIEWER_BACKUP_DIR:-/opt/backups/metaz/tiktok-review-pages}/${RELEASE_SHA}"
FILES=(
  public/tiktok-business-messaging.html
  public/tiktok-business-messaging-privacy.html
  public/tiktok-business-messaging-security.html
  public/tiktok-business-messaging-data-deletion.html
  public/tiktok-business-messaging-reviewer.html
)

if [[ "$(id -u)" -eq 0 ]]; then
  SUDO=()
else
  sudo -n true
  SUDO=(sudo -n)
fi

trap 'rm -f "$ARCHIVE"' EXIT

test -d "$APP_DIR"
test -f "$APP_DIR/docker-compose.yml"
test -f "$APP_DIR/.env"
test -f "$ARCHIVE"
for file in "${FILES[@]}"; do
  test -f "$APP_DIR/$file"
done

archive_listing="$(tar -tzf "$ARCHIVE" | sort)"
expected_listing="$(printf '%s\n' "${FILES[@]}" | sort)"
[[ "$archive_listing" == "$expected_listing" ]] || {
  echo 'Reviewer-page archive contains unexpected paths.' >&2
  exit 1
}

"${SUDO[@]}" mkdir -p "$BACKUP_DIR"
cd "$APP_DIR"
"${SUDO[@]}" tar -czf "$BACKUP_DIR/before-${RELEASE_SHA}.tgz" "${FILES[@]}"
"${SUDO[@]}" chmod 600 "$BACKUP_DIR/before-${RELEASE_SHA}.tgz"

staging="/tmp/metaz-review-pages-${RELEASE_SHA}"
rm -rf "$staging"
mkdir -p "$staging"
tar -xzf "$ARCHIVE" -C "$staging"

rollback() {
  echo 'Reviewer-page deploy failed; restoring previous five public files.' >&2
  cd "$APP_DIR"
  "${SUDO[@]}" tar -xzf "$BACKUP_DIR/before-${RELEASE_SHA}.tgz" -C "$APP_DIR" || true
  "${SUDO[@]}" docker compose build metaz-web || true
  "${SUDO[@]}" docker compose up -d metaz-web || true
  rm -rf "$staging" || true
}
trap rollback ERR

for file in "${FILES[@]}"; do
  owner="$(stat -c '%u' "$APP_DIR/$file")"
  group="$(stat -c '%g' "$APP_DIR/$file")"
  mode="$(stat -c '%a' "$APP_DIR/$file")"
  "${SUDO[@]}" install -o "$owner" -g "$group" -m "$mode" "$staging/$file" "$APP_DIR/$file"
done
rm -rf "$staging"

"${SUDO[@]}" docker compose config -q
"${SUDO[@]}" docker compose build metaz-web
"${SUDO[@]}" docker compose up -d metaz-web

for i in $(seq 1 45); do
  if curl -fsS --max-time 5 http://127.0.0.1/healthz | grep -Fq '"ok":true'; then
    break
  fi
  if [[ "$i" -eq 45 ]]; then
    "${SUDO[@]}" docker compose ps
    "${SUDO[@]}" docker compose logs --tail=120 metaz-web
    false
  fi
  sleep 2
done

for page in \
  tiktok-business-messaging.html \
  tiktok-business-messaging-privacy.html \
  tiktok-business-messaging-security.html \
  tiktok-business-messaging-data-deletion.html \
  tiktok-business-messaging-reviewer.html
do
  curl -fsS --max-time 5 "http://127.0.0.1/$page" >/dev/null
done

trap - ERR
echo "TikTok reviewer pages deployed from release $RELEASE_SHA"
