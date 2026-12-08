#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL must be set}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT must be set to the backup recipient public key}"
command -v pg_dump >/dev/null
command -v pg_restore >/dev/null
command -v age >/dev/null

BACKUP_DIR="${BACKUP_DIR:-/var/backups/chatpilot}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
work="$(mktemp "$BACKUP_DIR/.postgres-$stamp.XXXXXX")"
encrypted_tmp="$BACKUP_DIR/.postgres-$stamp.dump.age.tmp"
target="$BACKUP_DIR/postgres-$stamp.dump.age"
cleanup() { rm -f "$work" "$encrypted_tmp"; }
trap cleanup EXIT

pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-acl --file="$work"
pg_restore --list "$work" >/dev/null
age --recipient "$BACKUP_AGE_RECIPIENT" --output "$encrypted_tmp" "$work"
mv "$encrypted_tmp" "$target"
(cd "$BACKUP_DIR" && sha256sum "$(basename "$target")" > "$(basename "$target").sha256")
chmod 600 "$target" "$target.sha256"
printf 'Encrypted PostgreSQL backup created: %s\n' "$target"
