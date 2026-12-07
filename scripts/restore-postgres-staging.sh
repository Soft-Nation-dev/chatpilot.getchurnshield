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
command -v psql >/dev/null
(
  cd "$(dirname "$BACKUP_FILE")"
  sha256sum --check "$(basename "$BACKUP_FILE").sha256"
)
work="$(mktemp)"
trap 'rm -f "$work"' EXIT
age --decrypt --identity "$BACKUP_AGE_IDENTITY" --output "$work" "$BACKUP_FILE"
pg_restore --list "$work" >/dev/null
# Refuse application objects even when their names do not collide with the dump.
occupied="$(psql -XAt --set=ON_ERROR_STOP=1 --dbname="$RESTORE_DATABASE_URL" <<'SQL'
SELECT EXISTS (
  SELECT 1 FROM pg_namespace n
  WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
    AND (n.nspname <> 'public' OR EXISTS (
      SELECT 1 FROM pg_depend d
      WHERE d.refclassid = 'pg_namespace'::regclass AND d.refobjid = n.oid
    ))
);
SQL
)"
if [[ "$occupied" != f ]]; then
  printf 'Refusing restore into a nonempty staging database.\n' >&2
  exit 1
fi
pg_restore --dbname="$RESTORE_DATABASE_URL" --no-owner --no-acl --single-transaction --exit-on-error "$work"
printf 'Staging restore completed. Run application smoke tests before accepting it.\n'
