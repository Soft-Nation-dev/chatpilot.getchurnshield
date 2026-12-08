#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${REDIS_URL:?REDIS_URL must be set}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT must be set to the backup recipient public key}"
command -v redis-cli >/dev/null
command -v age >/dev/null

BACKUP_DIR="${BACKUP_DIR:-/var/backups/chatpilot}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
work="$(mktemp "$BACKUP_DIR/.redis-$stamp.XXXXXX")"
encrypted_tmp="$BACKUP_DIR/.redis-$stamp.rdb.age.tmp"
target="$BACKUP_DIR/redis-$stamp.rdb.age"
cleanup() { rm -f "$work" "$encrypted_tmp"; }
trap cleanup EXIT

redis-cli -u "$REDIS_URL" --rdb "$work"
test -s "$work"
age --recipient "$BACKUP_AGE_RECIPIENT" --output "$encrypted_tmp" "$work"
mv "$encrypted_tmp" "$target"
(cd "$BACKUP_DIR" && sha256sum "$(basename "$target")" > "$(basename "$target").sha256")
chmod 600 "$target" "$target.sha256"
printf 'Encrypted Redis backup created: %s\n' "$target"
