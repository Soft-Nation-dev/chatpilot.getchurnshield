#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${BACKUP_FILE:?BACKUP_FILE must point to a verified custom-format dump}"
: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL must point to an empty staging database}"
if [[ "${RESTORE_TARGET_ENV:-}" != "staging" ]]; then
  printf 'Refusing restore: RESTORE_TARGET_ENV must be exactly staging.\n' >&2
  exit 1
fi
if [[ ! -f "$BACKUP_FILE" || ! -s "$BACKUP_FILE" ]]; then
  printf 'Backup file is missing or empty.\n' >&2
  exit 1
fi
if [[ ! -f "$BACKUP_FILE.sha256" ]]; then
  printf 'Backup checksum file is missing.\n' >&2
  exit 1
fi
(
  cd "$(dirname "$BACKUP_FILE")"
  sha256sum --check "$(basename "$BACKUP_FILE").sha256"
)
pg_restore --list "$BACKUP_FILE" >/dev/null
# Restore into a separately provisioned, empty staging database. No --clean
# or --if-exists flags are used, so this script never drops existing objects.
pg_restore --dbname="$RESTORE_DATABASE_URL" --no-owner --no-acl --exit-on-error "$BACKUP_FILE"
printf 'Staging restore completed. Run application smoke tests before accepting it.\n'
