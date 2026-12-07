#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${BACKUP_FILE:?BACKUP_FILE must point to an encrypted custom-format dump}"
: "${BACKUP_AGE_IDENTITY:?BACKUP_AGE_IDENTITY must point to the private age identity}"
: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL must point to an empty staging database}"
if [[ "${RESTORE_TARGET_ENV:-}" != "staging" ]]; then
  printf 'Refusing restore: RESTORE_TARGET_ENV must be exactly staging.\n' >&2
  exit 1
fi
if [[ ! -f "$BACKUP_FILE" || ! -s "$BACKUP_FILE" || ! -f "$BACKUP_FILE.sha256" ]]; then
  printf 'Encrypted backup or checksum is missing.\n' >&2
  exit 1
fi
command -v age >/dev/null
command -v pg_restore >/dev/null
(
  cd "$(dirname "$BACKUP_FILE")"
  sha256sum --check "$(basename "$BACKUP_FILE").sha256"
)
work="$(mktemp)"
trap 'rm -f "$work"' EXIT
age --decrypt --identity "$BACKUP_AGE_IDENTITY" --output "$work" "$BACKUP_FILE"
pg_restore --list "$work" >/dev/null
# Restore only into a separately provisioned, empty staging database. No
# --clean or --if-exists flags are used; existing objects are never dropped.
pg_restore --dbname="$RESTORE_DATABASE_URL" --no-owner --no-acl --exit-on-error "$work"
printf 'Staging restore completed. Run application smoke tests before accepting it.\n'
