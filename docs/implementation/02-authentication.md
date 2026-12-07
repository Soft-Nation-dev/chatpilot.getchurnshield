# Group 2 — Authentication and account protection

**Status:** Assessment complete; implementation not yet started  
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

## Files expected to change

Likely scope includes `ChatPilot/src/auth/auth.service.ts`, controller/DTOs, auth tests, `ChatPilot/src/company/company.service.ts` and deletion-flow tests, `ChatPilot/prisma/schema.prisma`, a new additive Prisma migration, configuration service/config schema, environment examples, and WhatsApp session persistence/crypto services. Confirm exact dependencies before editing.

## Architecture and implementation decisions

Retain NestJS, Prisma/PostgreSQL, bcrypt password hashing, JWT and Baileys. Prefer additive schema changes and compatibility adapters. Do not expose whether an account exists. Keep password-reset and company-deletion challenges isolated by purpose. No production key rotation, production migration, WhatsApp session reset or customer-data deletion is authorized by this roadmap alone.

## Database migrations and compatibility considerations

The current OTP columns are legacy plaintext fields. Plan a migration that adds purpose-specific challenge state without breaking the existing deletion flow during rollout. Decide how and when legacy columns are retired only after compatibility tests and deployment sequencing are defined. Preserve existing token validation during a staged encryption-key transition.

## Environment variable requirements

A dedicated OTP HMAC/hash secret and a separate data-encryption key/key-version configuration may be required. Names and validation rules must be agreed in implementation; never put secret values in the repository. Existing `JWT_SECRET` and `JWT_REFRESH_SECRET` must remain distinct and must not be repurposed.

## Tests required

- Secure OTP generation and digest-at-rest assertions.
- Expiry, resend cooldown, attempt limit and generic account-recovery response.
- Atomic one-time consumption, including concurrent replay attempts.
- Password reset increments token version and rejects old access/refresh tokens.
- Password recovery cannot satisfy company deletion and vice versa.
- Company deletion OTP remains single-use and is not consumed by password-reset operations.
- OTP delivery failure does not leave a misleading usable challenge.
- No OTP/token/customer content appears in logs.
- Existing ciphertext remains readable throughout a staged encryption-key migration.
- WhatsApp session encryption/decryption and invalid-key failure behavior.

No Group 2 implementation tests have been run yet.

## Commit references

No Group 2 implementation commit exists at this assessment checkpoint.

## Remaining issues and blockers

The OTP delivery design needs a supported, configurable delivery path that does not depend on company ID 1. The encryption-key migration needs a versioned compatibility design. The company-deletion OTP flow must be updated in the same rollout as password recovery to avoid cross-purpose regressions.

## Deployment and verification requirements

Use additive migrations and validate them against a disposable PostgreSQL database first. Test OTP delivery with a controlled test account. Do not execute production migrations, rotate keys, invalidate production sessions or reset WhatsApp sessions until the migration and recovery plan has been reviewed and explicitly approved.

## Instructions for resuming development

Continue on `cloud-work`. Implement purpose-separated OTP storage and atomic consumption first, with tests for both password recovery and company deletion. Then address token revocation, configurable delivery, logging, encryption-key separation and WhatsApp credential encryption. Update this document and the permanent roadmap after each validated batch.

## Completion status

**Implemented:** no. **Tested:** no. **Merged:** no. **Deployed:** no. **Production-verified:** no. This document records an assessment, not completion.
