# Group 1 — Security and tenant isolation

**Status:** Implemented and merged; partially validated; production verification outstanding  
**Working branch:** `cloud-work`  
**Production branch:** `main`  
**Merge:** PR #1 — https://github.com/Soft-Nation-dev/chatpilot.getchurnshield/pull/1  
**Merge commit:** `86f308a8a4aa1e27865f50ed280e174fb75421b0`

## Objectives

Harden internal service boundaries, tenant ownership, privileged operations, customer-data visibility, and private media access without changing the platform architecture.

## Issues identified

The Group 1 work addressed unauthenticated internal/gateway operations, cross-tenant access paths, unsafe default administrative credentials, over-broad profile responses, phone-number visibility, and public access to private customer/property media. The roadmap still records an incomplete controller/role audit, media-fetch review, and production-equivalent smoke testing.

## Changes implemented

The merged change set and preceding commits include:
- Authenticated ChatPilot/WB service communication and protected internal maintenance operations.
- Removal or protection of unsafe administrative routes and default Bull Board credentials.
- Tenant-scoped checks on sensitive contact/message and Buyer Finder operations.
- Company/profile response allow-listing and restoration of default-deny agent phone visibility with owner-controlled per-agent permission.
- Tenant-bound media signing, private source-document handling, and explicit publication of marketing assets.
- Restrictions on cross-company social-account reassignment and privileged Buyer Finder actions.
- Regression coverage for internal authentication, company scope, social-account ownership, media access, and related sensitive paths.

## Files modified

The merged PR spans backend, WhatsApp gateway, frontend, deployment configuration, Prisma migration/schema, and regression tests. Consult the PR diff and merge commit for the authoritative complete file list.

## Architecture and implementation decisions

The existing NestJS, Next.js, Baileys, Prisma/PostgreSQL, Redis/BullMQ, Cloudflare and Hostinger architecture was retained. Customer phone visibility remains owner-controlled and denied by default for agents. Property documents and source uploads remain private; marketing media requires explicit publication. Cold/unsolicited outreach remains disabled.

## Database migrations and compatibility

The merge includes a migration for explicit company-asset publication metadata. Review migration history and production data before any further migration. No destructive production migration was run as part of this documentation checkpoint.

## Environment requirements

The deployment configuration references existing service/admin credentials and private-media controls. Confirm required values are configured consistently in Hostinger and Cloudflare environments without copying values into documentation. Keep `COLD_OUTREACH_ENABLED=false`.

## Tests and actual results

GitHub Actions runs associated with merge commit `86f308a8a4aa1e27865f50ed280e174fb75421b0` completed successfully:
- Validate application — run 47808642856 — success.
- Deploy backend to Hostinger VPS — run 47808642835 — success.
- Deploy frontend to Cloudflare Workers — run 47808642948 — success.

These are successful workflow results, not proof that every live tenant/media integration scenario was exercised. The roadmap's remaining live checks stay open.

## Commit references

- PR #1 merge: `86f308a8a4aa1e27865f50ed280e174fb75421b0`.
- Group 1 follow-up commits are recorded in the repository history and roadmap batch log.

## Remaining issues and blockers

- Complete route/controller authentication, role and tenant-IDOR audit.
- Validate OAuth callback ownership and token/account binding against live Meta.
- Exercise private Property Vault/R2 access and authorized publication using production-equivalent accounts.
- Review all remaining remote media-fetch paths and test redirect/origin/size restrictions.
- Verify customer-phone redaction and attachment access end-to-end for permitted and restricted agents.
- Confirm deployment secrets are aligned without exposing values; cold outreach stays disabled.

## Deployment and verification requirements

The merge triggered successful backend and frontend deployment workflows. Independently verify API health, authenticated gateway communication, tenant isolation, private media, agent phone permissions and Meta integration using non-destructive test accounts. Do not reset live WhatsApp sessions or delete customer data for testing.

## Instructions for resuming development

Start from the current `cloud-work` head. Re-read the roadmap's Group 1 open checklist, run focused tests, and close only checks supported by actual evidence. Continue with Group 2 on the same branch; do not merge further work into `main` until all remaining groups are complete and reviewed.

## Completion status

**Implemented:** yes. **Tested:** applicable CI passed. **Merged:** yes. **Deployed:** deployment workflows succeeded. **Production-verified:** partial; live integration checks remain outstanding. Group 1 is not represented as fully production-verified.


## Controller authorization inventory — 7 December 2026

A static inventory of the current API controller surface was performed on `cloud-work`. The review covered the admin, background-task, billing, Buyer Finder, company, content, leads, learning, notifications, social OAuth, Meta webhook, team, AI placeholder and WhatsApp webhook controllers.

- Admin and background-task routes are guarded by the administrative secret.
- ChatPilot-to-WhatsApp and WhatsApp-to-ChatPilot routes are guarded by the internal service credential.
- Tenant routes use JWT authentication and company membership/scope checks; resource-specific lookups in the reviewed company, leads, Buyer Finder, notifications, social and content services are tenant-scoped.
- Public-by-design routes include authentication/registration flows, the public plan catalogue, signed media access, OAuth callback, Meta webhook and payment-provider webhooks. The callback uses signed state and rechecks the active owner; Meta and payment webhook handlers verify provider signatures.
- The review found that `GET /billing/current` authenticated the user and scoped the data to their company but did not enforce the owner-only policy documented for billing. This is fixed in `0153eb1`; regression tests deny manager and agent access.

This is a source-level inventory, not a complete authorization acceptance. Remaining work is to finish service-level IDOR review for every nested resource identifier, agree and enforce the role matrix for destructive media/content operations, add/complete cross-tenant negative tests, and run non-destructive staging checks for private media, attachment links and phone redaction. Do not mark Group 1 complete from this static pass alone.

### WhatsApp delivery receipt tenant scope

The old status update filtered by WhatsApp message ID alone, while message ID uniqueness is per contact. The gateway now attaches its socket's session ID. The database update joins the contact's company and requires its unique session ID. Missing session IDs are rejected. Deploy the compatible gateway first in staging and verify two tenants with overlapping IDs.

Property deletion requires manager or owner access and scopes the database mutation to the workspace. AI tool start/completion/error logs now contain operation and internal IDs instead of customer details or tool inputs. Regression coverage checks permitted roles and agent refusal.

The standalone queue dashboard now uses the same configured username and password check as the embedded dashboard. Missing credentials disable access. Rotate any reused legacy credential before release.
