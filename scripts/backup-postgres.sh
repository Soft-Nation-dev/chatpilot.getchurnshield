#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL must be set}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/chatpilot}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp="$BACKUP_DIR/postgres-$stamp.dump.tmp"
target="$BACKUP_DIR/postgres-$stamp.dump"

cleanup() { rm -f "$tmp" "$tmp.sha256"; }
trap cleanup ERR INT TERM

pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-acl --file="$tmp"
pg_restore --list "$tmp" >/dev/null
sha256sum "$tmp" > "$tmp.sha256"
mv "$tmp" "$target"
mv "$tmp.sha256" "$target.sha256"
chmod 600 "$target" "$target.sha256"
printf 'PostgreSQL backup created: %s\n' "$target"
