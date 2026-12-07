# GitHub production deployment

The `main` branch is the production source of truth.

Repository: <https://github.com/Soft-Nation-dev/chatpilot.getchurnshield>

- Changes under `frontend/` deploy the Cloudflare Worker through
  `.github/workflows/deploy-frontend.yml`.
- Changes under `ChatPilot/`, `WB/`, or `infra/hostinger/` deploy a versioned
  release to Hostinger through `.github/workflows/deploy-backend.yml`.
- Every push and pull request runs the API tests and builds all three apps
  through `.github/workflows/ci.yml`.

Backup and staging restore procedures are documented in [`BACKUP_RESTORE.md`](BACKUP_RESTORE.md). These scripts are not scheduled or production-executed until a staging restore rehearsal and owner-approved retention policy are completed.

## Required GitHub Actions secrets

Configure these in **Settings → Secrets and variables → Actions**:

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Scoped token with Workers Scripts and R2 edit access |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account that owns `churnshield-frontend` |
| `VPS_HOST` | Hostinger VPS IP or hostname |
| `VPS_USER` | SSH deployment user |
| `VPS_SSH_PRIVATE_KEY` | Dedicated, forced-command deployment key; never commit it |
| `VPS_KNOWN_HOSTS` | Pinned `known_hosts` line for the VPS |

Backend application credentials remain only in
`/opt/churnshield/current/infra/hostinger/.env` on the VPS. Each release copies
that protected file forward, so Gemini, Groq, Meta, database, Paystack and
application secrets are not duplicated in GitHub.

## Deployment behavior

The backend workflow uploads a Git archive into a SHA-named release directory,
validates Docker Compose, builds both Node services, applies Prisma migrations,
checks the WhatsApp gateway and API health, reloads Caddy, and only then changes
the `/opt/churnshield/current` symlink.

The VPS public key entry uses `restrict` and a forced command implemented in
`scripts/github-vps-gate.sh`. The Actions key cannot start an interactive shell
or run commands outside the release upload/deployment protocol.

Use **Actions → Deploy backend to Hostinger VPS → Run workflow** or
**Deploy frontend to Cloudflare Workers → Run workflow** to redeploy without a
new commit.

## Continue development from ChatGPT Work on a phone

1. In ChatGPT Work, connect GitHub and grant it access to
   `Soft-Nation-dev/chatpilot.getchurnshield`.
2. Start a coding task against that repository. Ask it to work on a new
   `codex/<short-description>` branch and open a pull request instead of
   committing directly to `main`.
3. Review the pull request and its **Validate application** checks on GitHub.
4. Merge the pull request into `main` only after all checks pass. The path-based
   production workflows then deploy the affected service automatically.
5. Open the GitHub **Actions** tab and wait for the relevant production job to
   finish. A successful code push is not the same as a successful deployment.

Use this prompt as the starting point for a mobile ChatGPT Work task:

```text
Work in https://github.com/Soft-Nation-dev/chatpilot.getchurnshield.
Read README.md and docs/GITHUB_DEPLOYMENT.md before making changes. Preserve
existing behavior and tenant isolation. Create a codex/<short-description>
branch, never place credentials or .env values in Git, and do not edit
production secrets. Run the relevant tests and builds for every service you
change. Commit and push the branch, open a pull request, and report the checks
and any deployment-impacting paths. Do not merge or deploy until I approve it.
```

ChatGPT Work can only use files available in GitHub or attached to the task.
Local-only screenshots, documents, `.env` files, SSH keys, uploads, database
data, and WhatsApp session data are not available to it and must not be added to
the repository just to make them accessible.

## What runs after a merge

| Changed path | Automatic result after merging to `main` |
| --- | --- |
| `frontend/**` | Builds and deploys the Cloudflare Worker, including R2 media routes |
| `ChatPilot/**`, `WB/**`, `infra/hostinger/**`, or `scripts/deploy-vps.sh` | Validates both backend services, creates an immutable Hostinger release, migrates the database, and health-checks production |
| Documentation or other paths | Runs the full validation workflow but does not redeploy production |

The validation workflow uses Node.js 22 and runs:

```text
ChatPilot: npm ci, Prisma generate, tests, build
WB:        npm ci, tests, build
frontend:  npm ci, build
```

The production health endpoints are:

- Dashboard: <https://chatpilot.trygetchurnshield.com/>
- API: <https://api.trygetchurnshield.com/api/v1/>
- Admin: <https://admin.trygetchurnshield.com/admin>

## Production safety rules

- Never commit `.env` files, API keys, access tokens, SSH keys, database dumps,
  WhatsApp sessions, or customer uploads.
- Do not paste secret values into a task prompt, pull-request description,
  issue, commit message, build log, or source file. GitHub stores only the
  deployment secrets listed above; application-provider secrets remain on the
  VPS.
- Keep tenant-scoped queries and storage tenant-scoped. A change must never
  allow one company to see or operate on another company's data or social
  accounts.
- Do not use force-push, destructive database commands, or
  `docker compose down -v` in production.
- Do not bypass failed checks. Diagnose the failure, update the branch, and let
  the checks run again.

## Manual deployment from the configured Windows workstation

The repository root also has `npm run deploy`. It validates the applications,
pushes the current commit, deploys the Hostinger API and WhatsApp gateway using
the pinned workstation SSH key, deploys the Cloudflare frontend, and verifies
both public endpoints. This command is intentionally workstation-specific and
is not the method ChatGPT Work should use. Cloud/mobile work should rely on the
GitHub Actions workflows described above.

## Rollback

For a bad application release, revert the offending commit through GitHub and
merge the revert into `main`. The appropriate path-based workflow will build
and deploy the restored code as a new auditable release. If production is
unreachable and the normal workflow cannot recover it, follow
[`HOSTINGER_DEPLOYMENT.md`](HOSTINGER_DEPLOYMENT.md); do not improvise with
volume deletion or an untracked server edit.
