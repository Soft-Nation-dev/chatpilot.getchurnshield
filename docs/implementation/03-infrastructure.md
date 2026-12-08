# Group 3 — Deployment, infrastructure and disaster recovery

**Status:** Partial implementation committed; CI validation pending; not merged or deployed  
**Working branch:** `cloud-work`  
**Production branch:** `main`  
**Current draft PR:** #2 (kept unmerged under the final-only merge policy)

## Objectives

Make deployments predictable and fail-safe, validate production configuration before migration or service changes, establish health checks and improve backup, restore, rollback, staging and operational monitoring.

## Issues identified

Review of the current deployment path found:
- Production deployment is triggered by pushes to `main` (or manual dispatch), while validation runs on pull requests and `main` pushes. Feature-branch pushes do not directly deploy production.
- The Hostinger release script already validates Compose syntax and Caddy configuration, builds the backend/gateway, runs Prisma migrations, starts services, waits on basic HTTP checks and verifies authenticated ChatPilot-to-WB communication.
- The pre-migration deployment guard previously checked only `chatPilot_API_KEY` and `ADMIN_SECRET`. New dedicated OTP/data/session encryption keys could therefore be missing at release time.
- PostgreSQL already had a container health check. Redis, ChatPilot and WB did not have Compose health checks, and ChatPilot dependencies only waited for Redis/WB to start rather than become healthy.
- No repository-owned backup/restore scripts or documented tested retention/restore process were found in the inspected deployment files.
- No staging environment was confirmed.
- The deploy script does not implement a verified application rollback after a container health failure; the database migration also has no automatic rollback (which is intentional for safety).

## Changes implemented so far

- Extended the Hostinger pre-migration configuration guard to require `chatPilot_API_KEY`, `ADMIN_SECRET`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `DATA_ENCRYPTION_KEY`, `WHATSAPP_SESSION_ENCRYPTION_KEY` and `OTP_HASH_SECRET`. It checks the new dedicated secrets are at least 32 characters and all signing/data/OTP keys are distinct. It reports variable names only, never values.
- Added Redis, ChatPilot and WhatsApp gateway Docker Compose health checks.
- Changed ChatPilot startup dependencies to wait for Redis and the WhatsApp gateway to become healthy, rather than merely started.
- Added an infrastructure CI job to run shell syntax validation on deployment scripts and validate the Hostinger Compose file using the checked-in example environment file.
- Changed release extraction to use a temporary directory and atomic rename, avoiding partially extracted release directories.
- Added an application rollback attempt to the previous release when WB/API readiness or authenticated internal gateway checks fail. The rollback rebuilds the previous application images and restarts those services; it explicitly does not reverse database migrations.

## Files modified

- `scripts/deploy-vps.sh` (secret preflight, atomic release extraction and application rollback)
- `infra/hostinger/docker-compose.yml` (Redis/API/WB health checks and readiness dependencies)
- `.github/workflows/ci.yml`
- `docs/implementation/03-infrastructure.md`
- `docs/IMPLEMENTATION_ROADMAP.md`

## Architecture and implementation decisions

The existing GitHub Actions → pinned SSH deployment gate → Hostinger release directory → Docker Compose architecture is retained. Production deployment remains limited to `main` or explicit manual dispatch. No staging environment or new cloud service has been provisioned. Health checks use the existing API root endpoints and Redis' built-in `redis-cli ping`.

The deployment preflight intentionally blocks a future production deployment until the new dedicated secrets are provisioned. This avoids running migrations or replacing containers with a gateway that cannot decrypt persisted WhatsApp session state.

## Database migrations and compatibility

No Group 3 database migration was added. Existing PostgreSQL data and Redis volumes are untouched. The Group 2 challenge migration remains additive and must be tested against a disposable PostgreSQL instance before any production release.

## Environment variable requirements

The Hostinger `.env` must contain distinct random values (at least 32 characters) for:
- `DATA_ENCRYPTION_KEY`
- `WHATSAPP_SESSION_ENCRYPTION_KEY`
- `OTP_HASH_SECRET`

It must also contain the existing JWT signing keys, `chatPilot_API_KEY` and `ADMIN_SECRET`. Do not store values in GitHub files or commit them. The deployment guard validates presence, length and distinctness without printing values.

## Tests performed and actual results

- The previous Group 2 code checkpoint passed API Prisma generation, full Jest suite, API build, WB Jest suite/build and frontend build in CI run `47821367518`.
- The infrastructure CI job, deployment preflight, health checks and atomic release/rollback script changes passed GitHub Actions run `47822399567`: API Prisma generation/Jest/build, WB Jest/build, frontend build, deployment shell syntax and Hostinger Compose configuration all succeeded.
- No live Hostinger deployment, production secret update, migration, backup or restore was performed.

## Commit references

- Deployment preflight: `22ed013`
- Redis and application health checks: `1c56971`, `536ad6b`
- Infrastructure CI validation: `07ab490`
- Atomic release extraction and application rollback attempt: `979cafa`

## Remaining issues and blockers

- Provisioning the new secrets requires an authorized operator to update the Hostinger `.env`; no secret values were generated or deployed in this work.
- Define a staging environment and its data isolation.
- Decide backup destination, encryption, retention and off-site copy policy before implementing a backup job.
- Test PostgreSQL/Redis/R2 restore in a non-production environment.
- Verify the new rollback path with a deliberately failing non-production release; automatic rollback is application-only and does not reverse database migrations.
- Add disk, memory, CPU, queue-depth and application error-rate monitoring.
- Verify health checks against live service endpoints and confirm readiness behavior during cold start.
- Add release archive integrity checks and atomic extraction/activation.

## Deployment and verification requirements

Before the next production deployment, provision the dedicated secrets, validate the Hostinger Compose configuration, run the infrastructure CI job, test health checks and confirm backup availability. Do not run a restore against production, perform destructive rollback, or modify customer data without explicit approval.

## Instructions for resuming development

Continue on `cloud-work`. Close the CI validation checkpoint first. Then add non-production backup/restore procedures once a destination and retention policy are agreed, and implement tested release rollback. Keep the production deploy workflow limited to `main` and manual dispatch. Do not merge PR #2.

## Completion status

**Implemented:** partial. **Tested:** all four CI jobs passed in run `47822399567`, including infrastructure shell/Compose validation. **Merged:** no. **Deployed:** no. **Production-verified:** no. Staging, backup/restore, monitoring and rollback failure-injection remain open.


## Backup/restore tooling checkpoint

Added encrypted PostgreSQL and Redis backup scripts plus a guarded PostgreSQL restore script that only accepts `RESTORE_TARGET_ENV=staging` and does not drop existing objects. Backup payloads are encrypted with `age`, checksummed, and written with restrictive permissions. Added `docs/BACKUP_RESTORE.md` with the procedure and an owner-review retention proposal. CI syntax validation includes these scripts.

Not complete: no staging environment is provisioned, no backup script has been run against production, no restore rehearsal has occurred, R2 backup/versioning is not automated, and monitoring/retention schedules are not activated. Keep this group open until non-production restore evidence and owner-approved policy exist.

### Isolated restore rehearsal

CI now provisions disposable PostgreSQL databases, encrypts a synthetic backup, restores and checks the stored value, and verifies refusal on a target with an unrelated table. Restore now checks for application schema objects and runs pg_restore in one transaction. An environment-specific rehearsal with staging credentials, workloads and operator recovery checks is still required.
