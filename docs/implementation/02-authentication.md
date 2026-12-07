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
- `ChatPilot/prisma/schema.prisma`
- `ChatPilot/prisma/migrations/20261207130000_add_auth_challenges/migration.sql`
- `ChatPilot/src/config/config.configuration.ts` and `config.service.ts`
- `ChatPilot/.env.example`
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

**Validation status:** GitHub Actions PR validation run `47820297227` was observed in progress at this checkpoint. No pass/fail result is claimed yet. Local dependency installation and tests were not run because the execution environment cannot resolve GitHub/package hosts. The CI workflow runs Prisma generation, API Jest tests/build, WhatsApp gateway tests/build and frontend build.

Still required: expiry/cooldown edge cases, simultaneous resend/replay tests, delivery-failure behavior, full company-deletion consumption tests, log redaction, migration compatibility, refresh-token invalidation integration, existing ciphertext compatibility and WhatsApp session encryption tests.

## Commit references

Group 2 implementation commits are on `cloud-work`; the current PR #2 head is `5833e91b9a1710d3628567da94cea7166808250b`. Key commits include OTP utilities `de2b40d`, additive migration `55ef33a`, schema `d738b2c`, auth recovery `19a97b1` / `9741990` / `94620a0`, company deletion isolation `33958e5` / `5833e91`, and regression tests `c41c7c2`, `ebb25db`, `2fb5108`.

## Remaining issues and blockers

- `OTP_HASH_SECRET` must be added to the backend deployment secret store before OTP issuance can operate. No secret value has been generated, rotated or deployed here.
- `OTP_DELIVERY_COMPANY_ID` defaults to `1` for backward compatibility but can be configured. Verify the configured sender account before release.
- Simultaneous resend requests need a database-level serialization guard; the current cooldown logic is not yet proven race-safe.
- The dedicated data-encryption key migration and WhatsApp credential encryption remain outstanding.

## Deployment and verification requirements

Use the additive migration and validate it against a disposable PostgreSQL database first. Add a dedicated `OTP_HASH_SECRET` of at least 32 characters to deployment secrets and confirm `OTP_DELIVERY_COMPANY_ID` before enabling OTP issuance. Test delivery with a controlled account. No production migration, secret rotation, production deployment, session invalidation or WhatsApp reset has been performed for this group. Do not execute those actions until the migration and recovery plan has been reviewed and approved.

## Instructions for resuming development

Continue on `cloud-work`. Implement purpose-separated OTP storage and atomic consumption first, with tests for both password recovery and company deletion. Then address token revocation, configurable delivery, logging, encryption-key separation and WhatsApp credential encryption. Update this document and the permanent roadmap after each validated batch.

## Completion status

**Implemented:** partial. **Tested:** focused tests added; CI pending at last check. **Merged:** no (draft PR #2 only). **Deployed:** no. **Production-verified:** no. Group 2 remains in progress and must not be marked complete.
