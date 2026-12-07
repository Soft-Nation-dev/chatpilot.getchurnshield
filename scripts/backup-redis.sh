#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${REDIS_URL:?REDIS_URL must be set}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/chatpilot}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp="$BACKUP_DIR/redis-$stamp.rdb.tmp"
target="$BACKUP_DIR/redis-$stamp.rdb"

cleanup() { rm -f "$tmp" "$tmp.sha256"; }
trap cleanup ERR INT TERM

redis-cli -u "$REDIS_URL" --rdb "$tmp"
test -s "$tmp"
sha256sum "$tmp" > "$tmp.sha256"
mv "$tmp" "$target"
mv "$tmp.sha256" "$target.sha256"
chmod 600 "$target" "$target.sha256"
printf 'Redis backup created: %s\n' "$target"
