# Group 2 — Authentication and account protection

**Status:** Partial implementation committed; CI validation in progress; not merged or deployed  
**Working branch:** `cloud-work`  
**Target:** Existing NestJS authentication and Prisma user/account flows

## Objectives

Secure OTP generation and lifecycle, prevent account enumeration and brute-force verification, revoke sessions after password reset, separate password-recovery and company-deletion challenges, and protect authentication/encryption secrets without breaking existing sessions or encrypted data.

## Issues identified in current `cloud-work` source

The current `ChatPilot/src/auth/auth.service.ts` implementation:
- Generates six-digit password-reset OTPs with `Math.random()`.
- Stores the OTP in plaintext in `users.otp_code`.
- Uses a one-minute expiry but has no resend cooldown or verification-attempt counter/limit.
- Returns distinguishable errors for unknown phone numbers, enabling account enumeration.
- Lets `verifyOtp` report success without consuming or reserving the code.
- Re-reads and checks the same OTP in `resetPassword`, then clears it in a separate update; concurrent requests can race.
- Does not increment `token_version` when a password is reset, so existing access/refresh tokens are not explicitly invalidated by that event.
- Sends password-reset OTP through a hardcoded company lookup (`companyService.findById(1)`).

The company deletion flow in `ChatPilot/src/company/company.service.ts` also stores and checks its deletion OTP in the same `users.otp_code` / `otp_expires_at` fields. This creates cross-purpose OTP interference and means password recovery and destructive company deletion do not have independent challenge state.

The Prisma `users` model currently has only `otp_code` and `otp_expires_at` for OTP state. Existing JWT access and refresh signing secrets are separate in configuration, but the environment template states that `JWT_SECRET` also encrypts stored messages. That coupling needs a versioned, backward-compatible key migration; do not simply change the existing key.

## Planned implementation

1. Design separate, purpose-scoped OTP records/state for password recovery and company deletion, including hashed code, expiry, attempt count, resend timestamp/cooldown, and consumption state.
2. Generate OTPs with Node's cryptographically secure random APIs and store only a keyed digest or suitable password hash. Never log codes.
3. Make verification/consumption atomic and single-use, with database-side conditional updates or a transaction that prevents concurrent replay.
4. Apply bounded attempts and resend cooldown; return generic recovery responses regardless of whether the phone number exists.
5. On successful password reset, update the password, consume the challenge and increment `token_version` atomically so existing tokens are invalidated.
6. Replace hardcoded company-1 delivery assumptions with a configurable OTP delivery abstraction, while retaining the current WhatsApp provider until a safe configuration is established.
7. Review refresh-token rotation/replay behavior, cookie flags and browser token storage.
8. Introduce a distinct encryption key with explicit key versioning and dual-read migration for existing ciphertext. Do not rotate production keys or rewrite encrypted data without owner approval and a tested recovery plan.
9. Encrypt persisted Baileys/WhatsApp credentials and sensitive state at rest, with key separation and recovery documentation.
10. Redact OTPs, access/refresh tokens, secrets, phone numbers and message content from authentication logs.

## Files changed so far

- `ChatPilot/src/common/otp.ts` and `otp.spec.ts`
- `ChatPilot/src/auth/auth.service.ts` and `auth.otp.spec.ts`
- `ChatPilot/src/company/company.service.ts` and `company-otp.spec.ts`
- `ChatPilot/src/common/crypto/message-crypto.ts` and `message-crypto.spec.ts`
- `ChatPilot/prisma/schema.prisma`
- `ChatPilot/prisma/migrations/20261207130000_add_auth_challenges/migration.sql`
- `ChatPilot/src/config/config.configuration.ts` and `config.service.ts`
- `ChatPilot/.env.example`
- `WB/src/whatsapp/helpers/session-crypto.ts`, `session-crypto.spec.ts`, `prisma-auth-state.ts` and `session-manager.ts`
- `WB/.env.example` and `infra/hostinger/.env.example`
- `docs/implementation/02-authentication.md` and `docs/IMPLEMENTATION_ROADMAP.md`

Refresh-token storage/rotation, data-encryption key separation and WhatsApp credential encryption have not yet been implemented.

## Architecture and implementation decisions

Retain NestJS, Prisma/PostgreSQL, bcrypt password hashing, JWT and Baileys. Prefer additive schema changes and compatibility adapters. Do not expose whether an account exists. Keep password-reset and company-deletion challenges isolated by purpose. No production key rotation, production migration, WhatsApp session reset or customer-data deletion is authorized by this roadmap alone.

## Database migrations and compatibility considerations

The current OTP columns are legacy plaintext fields. Plan a migration that adds purpose-specific challenge state without breaking the existing deletion flow during rollout. Decide how and when legacy columns are retired only after compatibility tests and deployment sequencing are defined. Preserve existing token validation during a staged encryption-key transition.

## Environment variable requirements

A dedicated OTP HMAC/hash secret and a separate data-encryption key/key-version configuration may be required. Names and validation rules must be agreed in implementation; never put secret values in the repository. Existing `JWT_SECRET` and `JWT_REFRESH_SECRET` must remain distinct and must not be repurposed.

## Tests required and current results

Added tests for secure OTP generation/digest comparison, generic unknown-account recovery response, keyed digest persistence, invalid-code attempt increments, transactional challenge consumption/token-version increment, and distinct company-deletion challenge creation.

**Validation status:** GitHub Actions PR validation run `47821367518` completed successfully across all three jobs:
- API: dependency install, Prisma client generation, full Jest suite and NestJS build — success.
- WhatsApp gateway: dependency install, Jest suite and build — success.
- Frontend: dependency install and Next.js build — success.

This confirms CI at the recorded branch head, not production migration or live session verification. No local dependency install was possible because this environment cannot resolve GitHub/package hosts.

Still required: verify migration execution against disposable PostgreSQL; test delivery failure and replay/concurrency against a real database; refresh-token rotation/replay review; broad log redaction; legacy ciphertext migration; and live encrypted WhatsApp session reconnect/persistence tests.

## Commit references

Group 2 implementation commits are on `cloud-work`; PR #2 remains draft and unmerged. The validated CI run `47821367518` was associated with commit `00df88f5217214eb317d4407c36612f67e249c9a`. Key commits include OTP utilities `de2b40d`, challenge migration `55ef33a`, message encryption `6d5885b`, WhatsApp session encryption `64006bc` / `3fc729c`, serialized resend changes `c932025` / `4fcb0cb`, and tests `54bfe9a`, `f2d9768`, `fb53d71`, `3ee8704`, `00df88f`.

## Remaining issues and blockers

- `OTP_HASH_SECRET` must be added to the backend deployment secret store before OTP issuance can operate. No secret value has been generated, rotated or deployed here.
- `DATA_ENCRYPTION_KEY` must be added to the ChatPilot deployment environment before new message/contact writes use the separate key; absent it, the compatibility fallback continues to write legacy `enc:v1` values.
- `WHATSAPP_SESSION_ENCRYPTION_KEY` must be added to the shared Hostinger `.env` before the gateway can initialize sessions. Existing plaintext session rows are migrated on next state save; no session reset has been performed.
- `OTP_DELIVERY_COMPANY_ID` defaults to `1` for backward compatibility but can be configured. Verify the configured sender account before release.
- Refresh-token rotation/replay handling and a full authentication log audit remain open.

## Deployment and verification requirements

Use the additive migration and validate it against a disposable PostgreSQL database first. Configure distinct random secrets (at least 32 characters) for `OTP_HASH_SECRET`, `DATA_ENCRYPTION_KEY` and `WHATSAPP_SESSION_ENCRYPTION_KEY`; do not reuse JWT signing keys. Confirm `OTP_DELIVERY_COMPANY_ID` and test delivery with a controlled account. Verify legacy encrypted messages and WhatsApp session rows before rollout. No production migration, secret rotation, production deployment, session invalidation or WhatsApp reset has been performed for this group. Do not execute those actions until the migration and recovery plan has been reviewed and approved.

## Instructions for resuming development

Continue on `cloud-work`. Implement purpose-separated OTP storage and atomic consumption first, with tests for both password recovery and company deletion. Then address token revocation, configurable delivery, logging, encryption-key separation and WhatsApp credential encryption. Update this document and the permanent roadmap after each validated batch.

## Completion status

**Implemented:** substantial partial implementation. **Tested:** API tests/build, WB tests/build and frontend build passed in CI run `47821367518`. **Merged:** no (draft PR #2 only). **Deployed:** no. **Production-verified:** no. Refresh-token replay review, full log audit, deployment secret provisioning and production-equivalent migration/session checks remain before Group 2 can be complete.


## Refresh-token rotation checkpoint

- Added a per-user SHA-256 digest of the currently valid refresh token; the raw token is never stored.
- Refresh tokens now include a unique JTI and are rotated after successful use. A fresh login starts a new token version and replaces the previous refresh-token family; the current implementation therefore allows one active refresh session per user.
- A signed refresh token whose digest no longer matches the stored digest is treated as replay; the token version is incremented and the current refresh family is cleared.
- Legacy sessions with no stored digest can be upgraded once on their first refresh.
- Password reset, admin session revocation, account/role changes and team revocation clear the stored refresh digest together with token-version invalidation.
- Regression tests cover normal rotation, replay revocation and one-time legacy upgrade.

Still open: browser storage/cookie review, a multi-device session model if required, full log audit and production migration/rollout validation. Existing clients may need to log in again after rollout if their legacy refresh token cannot be upgraded.

### Invitation acceptance and session issuance

Activation now conditionally consumes a still-valid invitation in the same transaction that establishes the session. A login that overlaps password reset or revocation must still match the credential version when the new session is written. Regression coverage checks the activation predicates and that an unsuccessful claim cannot issue tokens. Disposable database concurrency validation remains open.

Added a PostgreSQL concurrency test for two simultaneous acceptances of one invitation. It checks one activation, one token-version increment, rejection of the other acceptance and persistence of the winning refresh digest.

Team role changes and revocations now lock the workspace before rechecking the actor and counting active owners. Changes to role or phone visibility invalidate the member’s current session. Restore requires a revoked member. The PostgreSQL suite exercises simultaneous mutual revocations.

Browser storage review: `frontend/src/lib/auth.ts` stores both access and refresh tokens in localStorage. Same-origin JavaScript can read both. Moving refresh credentials to a server-set HttpOnly cookie requires coordinated login, refresh, logout, origin and cross-site request checks before release.

New team invitations store a SHA-256 digest of the random invitation code. Existing unexpired invitations can still be accepted once. A stored digest is rejected as an invitation credential. Concurrent acceptance is covered on PostgreSQL.
