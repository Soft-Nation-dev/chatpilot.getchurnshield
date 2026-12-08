# Backup and restore operations

## Scope and current state

The repository now contains encrypted PostgreSQL and Redis backup scripts and a guarded PostgreSQL-to-staging restore script:

- `scripts/backup-postgres.sh`
- `scripts/backup-redis.sh`
- `scripts/restore-postgres-staging.sh`

These scripts are not scheduled and have not been run against production. A staging environment and a restore rehearsal are still required before this group can be marked complete.

## Encryption and storage

Install `age`, `pg_dump`, `pg_restore` and `redis-cli` on the backup runner. Configure:

- `DATABASE_URL` for the source PostgreSQL database.
- `REDIS_URL` for the source Redis instance.
- `BACKUP_AGE_RECIPIENT` with the age public recipient key.
- `BACKUP_DIR` with a private directory (default `/var/backups/chatpilot`).

The scripts use restrictive file permissions, encrypt backup payloads before leaving the process, and write SHA-256 checksums for the encrypted files. The matching age private identity must be stored separately in an approved secrets vault/offline recovery location; never put it on the VPS or in Git. Copy completed encrypted backups off-host to a separately controlled storage location. A local VPS copy alone is not a disaster-recovery backup.

## PostgreSQL backup

Run from a trusted backup runner:

```bash
DATABASE_URL='…' BACKUP_AGE_RECIPIENT='age1…' BACKUP_DIR='/secure/backups' bash scripts/backup-postgres.sh
```

The script creates a custom-format dump, validates its archive directory, encrypts it, and writes a checksum. It does not run migrations, alter the source database, or delete older backups.

## Redis backup

```bash
REDIS_URL='rediss://…' BACKUP_AGE_RECIPIENT='age1…' BACKUP_DIR='/secure/backups' bash scripts/backup-redis.sh
```

Redis RDB snapshots may contain BullMQ jobs. Do not start workers against a restored Redis snapshot until operators have reviewed queued jobs and confirmed that stale/replayed jobs cannot send messages or repeat external actions.

## PostgreSQL staging restore

Provision a separate empty staging database first. Then run:

```bash
RESTORE_TARGET_ENV=staging \
RESTORE_DATABASE_URL='postgresql://…/chatpilot_staging' \
BACKUP_FILE='/secure/backups/postgres-<timestamp>.dump.age' \
BACKUP_AGE_IDENTITY='/secure/keys/backup-restore.agekey' \
bash scripts/restore-postgres-staging.sh
```

The script checks the encrypted backup checksum, decrypts to a private temporary file, validates the PostgreSQL archive, and restores without `--clean` or `--if-exists`. It refuses to run unless `RESTORE_TARGET_ENV=staging`. The target must be empty. Run application migrations only according to the approved staging rehearsal procedure, then test API, WhatsApp gateway, queue and frontend behavior.

## R2 and retention policy

R2 object backup/versioning and deletion lifecycle are not automated by these scripts. Before activation, confirm the bucket's versioning/retention capabilities, object inventory, and an independent restore path. Preserve tenant paths and do not delete an object until database references and publication state have been reconciled.

Suggested policy for owner review (not yet activated): daily PostgreSQL backups retained for 14 days, weekly copies retained for 8 weeks, daily Redis snapshots retained for 7 days, and R2 object versioning/replication according to the agreed customer-data retention and cost policy. Encrypt off-host copies and periodically test restoration.

## Safety boundary

No production backup, restore, migration, Redis replay, R2 lifecycle change, or scheduled job has been executed as part of this code change. A verified non-production restore rehearsal and owner-approved retention/storage settings remain acceptance requirements.
