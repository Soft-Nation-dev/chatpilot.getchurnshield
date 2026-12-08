# ChurnShield Implementation Roadmap

**Working branch:** `cloud-work`  
**Baseline:** `main` at `079ad456e5e51e1686cdcd048b2d57305e837bc2` (7 December 2026 archive)  
**Status:** Active — security-first remediation  
**Rule:** Keep the existing architecture. Improve it incrementally; do not rewrite the platform.

## Working agreement

- All development work goes to `cloud-work`; do not create per-feature branches.
- Keep changes grouped into reviewable batches and commit them to `cloud-work`.
- Run the most relevant tests, builds, lint and security checks available for each batch.
- Do not merge any further implementation changes into `main` until all remaining implementation groups (2–10) are complete, tested and reviewed as an integrated release.
- CI success is necessary but not sufficient for the final merge; complete code review, migration/configuration review and release-readiness checks first.
- After the single final merge, verify deployment separately. Do not use `main` as an intermediate integration branch.
- Never expose secret values in source, logs, commits or this roadmap.
- Do not run production migrations, rotate credentials, delete customer data, reset WhatsApp sessions, deploy manually, or change external services without explicit task-specific approval.
- Update this file whenever a task changes status, a decision is made, or a batch is committed/validated.

## Confirmed product decisions

1. Cold/unsolicited outreach remains disabled. Do not enable it as part of remediation.
2. Revised by owner on 7 December 2026: agents cannot view full customer phone numbers by default. Retain the original owner-controlled per-member permission; do not automatically grant it on invitations or role changes. Remove the unmerged blanket grant migration.
3. Property documents and source uploads remain private. Marketing assets must be explicitly published before public/social use.
4. Buyer Finder allocations remain exclusive for now. Revisit the allocation model after the planned Apify scraping/“Ampify” work is implemented.
5. Paystack is the intended payment provider. Inspect the existing GetChurnShield website repository for its integration when billing work begins. Subscription plans and pricing will be supplied later; do not invent them.
6. Keep Baileys for now and stabilize it. Revisit the official WhatsApp Business Platform as a future option.
7. Add an automatic-publishing setting/toggle on the Content page. Default to manual approval until the owner explicitly enables automatic publishing.
8. Do not rewrite the platform. Retain NestJS, Next.js, PostgreSQL/Prisma, Redis/BullMQ, Cloudflare, Docker and the existing modular service boundaries unless evidence requires a targeted change.

## Required implementation records

Maintain the individual group records under `docs/implementation/` as work progresses. Group 1 and Group 2 assessment records are now present at `docs/implementation/01-security.md` and `docs/implementation/02-authentication.md`. Create records 03–10 when those groups begin; keep each record synchronized with this roadmap.

## Priority definitions

- **P0 — Critical:** security, tenant isolation, credential exposure, destructive unauthenticated operations.
- **P1 — High:** data integrity, messaging reliability, backups/deployment safety, property/media correctness.
- **P2 — Product:** Buyer Finder, social/content workflows, subscriptions and admin features.
- **P3 — Engineering:** test depth, maintainability, performance and documentation.

## Batch 0 — Repository and workflow setup

- [x] Receive and extract the repository archive locally.
- [x] Verify archive baseline SHA against the GitHub `main` ref.
- [x] Create the shared working branch `cloud-work` from `main`.
- [x] Add this roadmap to `cloud-work` and keep it current.
- [ ] Establish baseline test/build results for ChatPilot, WB and frontend.
- [x] Confirm GitHub Actions validation triggers for pull requests from `cloud-work` (PR #1, run 47780944522).
- [x] Record CI/environment blockers without bypassing required checks (local DNS/dependencies unavailable; use remote CI).

## Batch 1 — Security and tenant isolation (P0)

- [x] Authenticate WB-to-ChatPilot inbound, status, delivery-update and media-upload webhook requests using the existing shared internal service credential; reject missing/invalid credentials.
- [x] Add the corresponding credential to WB configuration and ensure every outbound WB webhook call sends it.
- [x] Authenticate ChatPilot-to-WB operations as well (guard, client credential and authenticated deployment health check; CI 47789331826 passed).
- [x] Protect background-task enqueue and stale-job maintenance endpoints; replace destructive GET operations with authenticated POST/administrative operations.
- [x] Remove or lock down the unauthenticated database-wide duplicate-contact merge endpoint; provide a safe, authenticated maintenance path only if still needed.
- [x] Protect the all-company WhatsApp connection-status synchronization endpoint.
- [ ] Enforce contact/company ownership in every message, history, automation, asset and Buyer Finder route; use tenant-scoped database queries where practical.
- [x] Fix the authenticated send-message route so the selected contact must belong to the requested company.
- [ ] Audit all controller routes for missing authentication, missing role checks and cross-tenant IDOR.
- [x] Prevent cross-company social-account reassignment (five regression tests; CI run 47786696248 passed).
- [ ] Revalidate OAuth callback owner authorization and manual token/account binding (implemented; CI passed; live Meta validation pending).
- [x] Remove insecure default Bull Board credentials; fail closed when credentials are missing and compare credentials safely.
- [x] Return allow-listed company/profile DTOs; never return internal credentials such as integration API keys to ordinary users.
- [ ] Apply contact-phone redaction consistently. Agent default grant reversed; retain explicit owner permission. Restricted agents receive redacted legacy Leads, Buyer Finder prospect data, contact history and nested chat previews; raw chat upload paths are now blocked and tenant-scoped message reads issue short-lived opaque attachment links. Real end-to-end verification remains open.
- [ ] Verify private Property Vault documents cannot be fetched anonymously or through a public R2 URL; tenant-bound media signatures, same-company property references, PDF publication denial and authorized explicit marketing publication implemented; CI 47790019853 passed; real R2/VPS smoke tests pending.
- [ ] Validate and constrain remote media fetches: PDF and WB outbound media downloads now require configured media origins, no redirects and bounded sizes; remaining AI media-fetch paths require review and production-equivalent smoke tests.
- [x] Add regression tests for unauthorized, cross-company and allowed same-company access (internal service guards, contact send, OAuth ownership, company settings, media access/signatures and Buyer Finder). End-to-end deployment smoke tests remain open.

**Acceptance:** No unauthenticated caller can trigger privileged internal jobs or mutate tenant data; a user cannot access another company's contacts, messages, media or credentials; approved agents can see phone numbers only within their permission scope.

**Completion record:** PR #1 merged as `86f308a8a4aa1e27865f50ed280e174fb75421b0`. The merge commit's validation, backend deployment and frontend deployment workflows all completed successfully (runs 47808642856, 47808642835 and 47808642948). This confirms CI/deployment workflow success, not full production verification. The remaining audit, live Meta/R2/media checks and end-to-end permission checks remain open. See `docs/implementation/01-security.md`.

**Batch 1 note:** Prior commits implement signed private-media access and explicit marketing publication controls, including document-page derivatives. End-to-end privacy checks, remote-fetch restrictions and a complete route/role audit remain open. CI run 47780944522 passed API tests/build, WB tests/build and frontend build at `40383a1a73a0085e2e3ce63fafc719be3133096a`; this is not a production verification. Subsequent CI runs 47786696248, 47788627603, 47788951330, 47789331826 and 47790019853 passed. This batch also adds safe Buyer Finder settings writes, removes global scan metadata from tenant responses, and restricts settings/manual scan roles; CI 47790855491 passed. Chat attachments now use message-bound expiring links, generic static uploads are disabled, and AI history uses only signed stored chat images; CI 47791321900 passed. Contact bot/lifecycle mutation responses now acknowledge operations without returning internal database rows; company scope fails closed on invalid IDs; authenticated webhook and contact-list requests have basic validation/bounds. Latest changes require CI. Legacy non-image chat attachments stored only in free text remain hidden until a structured attachment model is added. Before a production merge, verify the configured shared `chatPilot_API_KEY` matches between services, verify `ADMIN_SECRET`, confirm `COLD_OUTREACH_ENABLED` remains false, and review the remaining media publication migration (blanket phone grant migration removed) and media privacy behavior with production-equivalent fixtures. Do not expose values or bypass checks.

## Batch 2 — Authentication and account protection (P0)

- [x] Generate OTPs with Node's cryptographically secure random source (`randomInt`).
- [x] Hash OTPs at rest with a dedicated keyed HMAC digest; never store the code in the new challenge records.
- [x] Add expiry, five-attempt limit, verification state and conditional single-use challenge consumption.
- [x] Add resend cooldown (concurrent resend serialization still requires validation/hardening).
- [x] Separate password-recovery and company-deletion OTP state using purpose-scoped `auth_challenges`; legacy user OTP columns remain for compatibility and are no longer used by these flows.
- [x] Return a generic password-recovery response for known and unknown phone numbers.
- [x] Increment `token_version` atomically with successful password reset.
- [x] Replace hardcoded OTP sender company ID with `OTP_DELIVERY_COMPANY_ID` configuration (default remains 1 for backward compatibility).
- [x] Add per-user hashed refresh-token rotation, one-time legacy upgrade and replay-family revocation; clear stored hashes on password reset, admin/session revocation and role/status changes. [ ] Review cookie flags and browser storage.
- [x] Add versioned data-key support (`enc:v2`) while retaining legacy `enc:v1` decryption with `JWT_SECRET`; configure `DATA_ENCRYPTION_KEY` before release.
- [x] Encrypt persisted Baileys credentials and Signal keys with AES-256-GCM; require `WHATSAPP_SESSION_ENCRYPTION_KEY` and migrate legacy rows on next state save.
- [ ] Complete the full log audit; selected pairing-code, phone and session-object logs have been redacted.
- [x] Add focused OTP, challenge, message-key and WhatsApp-session encryption tests; API/WB tests and builds plus frontend build passed in CI run 47821367518.

**Batch 2 status:** Substantial partial implementation is committed to `cloud-work` and held in draft PR #2. CI run `47821367518` passed API tests/build, WhatsApp gateway tests/build and frontend build. Group 2 remains incomplete: refresh-token replay/rotation review, full log audit, production migration validation and deployment key provisioning remain open. Configure distinct random secrets (32+ characters) for `OTP_HASH_SECRET`, `DATA_ENCRYPTION_KEY` and `WHATSAPP_SESSION_ENCRYPTION_KEY` before release; no production secret changes or deployment have been performed. See `docs/implementation/02-authentication.md`.

## Batch 3 — Deployment and disaster recovery (P1)

- [ ] Establish or document a safe staging environment.
- [x] Keep production deployment restricted to `main` pushes/manual dispatch; PR validation is separate and feature branches do not deploy.
- [x] Add an infrastructure CI job for deployment-script syntax and Compose configuration validation; merge remains blocked by the final-only release policy.
- [ ] Document GitHub/VPS deployment ownership and remove conflicting legacy paths where safe.
- [x] Add a pre-migration guard for required auth/data/session encryption secrets; validate minimum lengths and distinctness without printing values.
- [ ] Approve and activate PostgreSQL, Redis and R2 backup/retention policies (encrypted PG/Redis scripts and a proposed schedule are documented; R2 lifecycle remains open).
- [ ] Provision staging and test restore procedures there (guarded PG restore tooling is committed but not executed).
- [ ] Test migration-safe rollback and release procedures; atomic release extraction and an application rollback attempt on internal health failures have been implemented, but need failure-injection validation and do not reverse DB migrations.
- [x] Add Redis, ChatPilot and WhatsApp gateway health checks; PostgreSQL health check already existed.
- [ ] Add disk, memory, CPU, queue-depth and error-rate monitoring.

**Batch 3 status:** Partial deployment hardening is committed to `cloud-work`; all four CI jobs passed in run `47822399567`, including shell syntax and Hostinger Compose validation. The deploy script uses atomic release extraction and attempts application rollback on internal health failures, but this path is not yet failure-injection tested and never reverses DB migrations. No staging or backup/restore system is in place. Deployment blocks before migrations if dedicated Group 2 secrets are absent or weak. See `docs/implementation/03-infrastructure.md`.

## Batch 4 — WhatsApp gateway reliability (P1)

- [x] Remove fake pairing-code fallback generation and redact pairing-code/QR secrets from logs.
- [x] Add per-session creation locking and one reconnect timer per session; broader stale-socket audit remains.
- [ ] Verify valid auth state is preserved across temporary network failures with reconnect integration tests.
- [x] Add auth-state flush and Nest-managed graceful shutdown without logging the WhatsApp account out.
- [ ] Add durable caller/job idempotency and retry/backoff; [x] persist monotonic sent/delivered/read receipt states.
- [x] Ensure failed sends are not recorded as successful (ChatPilot now requires a gateway message ID before persisting an outbound row).
- [ ] Align supported media types and size limits between WB and ChatPilot.
- [ ] Verify human takeover and AI reply processing cannot race.
- [x] Add focused gateway lifecycle tests; full reconnect/delivery regression suite remains open.

**Batch 4 status:** Partial lifecycle hardening is committed to `cloud-work`; fake pairing fallback removed, duplicate session creation guarded, reconnect timers deduplicated and graceful credential flush added. Lifecycle CI run 47823122880 passed; controlled reconnect/restore verification remains open. Delivery idempotency and retry-state work is still outstanding. See `docs/implementation/04-whatsapp-gateway.md`.

## Batch 5 — Property Vault, PDF ingestion and media (P1)

- [ ] Fix PDF text/image extraction context mismatch.
- [ ] Improve property-to-image association and preserve manual corrections.
- [ ] Add PDF fixtures for text-based, scanned and mixed documents.
- [ ] Make ingestion fully idempotent; [x] expose pending/processing/completed/failed status and bounded failure detail in the Media Library.
- [ ] Enforce file type, size, page-count and processing-time limits.
- [ ] Separate private source documents from explicitly published marketing derivatives.
- [ ] Define a single source of truth for R2/VPS storage, deletion and lifecycle cleanup.
- [ ] Add orphaned asset cleanup and property/media integrity checks.

## Batch 6 — AI conversation and automation (P1)

- [ ] Verify workload-specific Cloudflare/Groq/Gemini routing and fallback policies.
- [ ] Standardize provider errors, timeouts, quota handling and retry behavior.
- [x] Prevent duplicate identical tool execution within a provider turn and restrict fallback tools after side effects; [ ] add durable action keys across queue/job retries.
- [ ] Apply customer-output safety/grounding checks to all outbound AI paths.
- [ ] Protect tools against prompt injection and unauthorized business actions.
- [ ] Prevent fabricated inventory, pricing, availability and booking confirmations.
- [ ] Verify conversation memory, state transitions and takeover/resume behavior.
- [ ] Correct follow-up eligibility, timing, opt-out and delivery reporting.
- [ ] Enforce per-company AI budgets and record costs consistently.
- [ ] Add realistic real-estate conversation regression tests.

## Batch 7 — Buyer Finder and legacy Leads (P2)

- [ ] Keep cold/unsolicited outreach disabled (legacy lead enqueue and worker, Buyer Finder action gates implemented; pending CI and production config verification).
- [ ] Keep allocations exclusive pending the future Apify/Ampify scraping design.
- [ ] Review global pool allocation and prevent cross-company duplicate allocation.
- [ ] Enforce shadow mode, daily limits and do-not-contact/opt-out rules at the backend.
- [ ] Improve deduplication, classification, Nigerian location matching and scan recovery.
- [ ] Verify connected Meta account ownership and tenant boundaries.
- [ ] Add scan provenance, partial-failure reporting and cost controls.
- [ ] Revisit allocation and sourcing architecture after Apify/Ampify implementation.

## Batch 8 — Facebook, Instagram and content automation (P2)

- [ ] Verify Meta OAuth ownership, token expiry and reconnection flows.
- [ ] Persist and deduplicate webhook events before acknowledging them.
- [ ] Verify platform-specific comment, DM and private-reply eligibility.
- [ ] Prevent duplicate publishing during retries and recover partial publishing.
- [x] Add an owner-controlled automatic-publishing toggle on the Content Automation page.
- [x] Default the toggle to OFF; require approval when OFF.
- [x] Enforce the setting in backend scheduling and API updates; managers cannot change the owner-only toggle.
- [ ] Require explicit publication status for marketing assets; keep source property documents private.
- [ ] Improve timezone-aware scheduling, publishing audit history and attribution.

## Batch 9 — Subscriptions, Paystack and administration (P2)

- [x] Inspect both accessible GetChurnShield website repositories; they contain legacy churn-retention/telemetry flows and no reusable Paystack/Flutterwave integration for this real-estate product. Do not copy their unrelated MAU pricing.
- [x] Use the owner-supplied real-estate pricing flyer as the commercial source of truth for Solo Realtor, Agency / Team and Enterprise.
- [x] Add tenant-scoped payment transaction ledger, subscription cycle field and migrations.
- [x] Add plan catalogue and quoted monthly, six-month (60% upfront) and annual (70% upfront) amounts, plus setup deposit/balance amounts.
- [x] Add owner-only hosted Paystack and Flutterwave checkout initialization.
- [x] Verify webhook signatures and provider-side transaction status, currency, reference and amount before settlement; make pending-to-paid settlement idempotent.
- [x] Add owner billing page, transaction history and admin billing-cycle visibility.
- [x] Owner confirmed that both setup payments count toward the same first monthly invoice on all three plans. Paying both fully settles the month.
- [ ] Configure provider secrets in deployment secret storage; run Paystack and Flutterwave sandbox tests and configure callback/webhook URLs.
- [ ] Complete payment reconciliation, refunds/chargebacks, cancellation/renewal handling and failed-checkout cleanup.
- [ ] Enforce plan entitlements across team, WhatsApp, social, lead and AI operations; current catalogue is not an enforcement layer.
- [ ] Strengthen payment-related admin audit trail and verify production-equivalent migrations.
- [ ] Standardize owner/manager/agent permissions and team-member revocation.

## Batch 10 — Tests, performance and technical debt (P3)

- [ ] Establish baseline test coverage and identify untested critical paths.
- [ ] Add frontend component/integration tests and end-to-end customer journeys.
- [ ] Add PostgreSQL/Redis integration tests for tenant and queue behavior.
- [ ] Require lint, type checks, tests and builds in CI.
- [ ] Add dependency and vulnerability scanning.
- [ ] Review missing foreign keys, tenant constraints and retention rules.
- [ ] Consolidate duplicate configuration, provider and storage logic.
- [ ] Remove misleading placeholders and obsolete code only after confirming no runtime dependency.
- [ ] Improve pagination, indexing, query plans and queue backpressure.
- [ ] Load-test before scaling infrastructure or splitting services.

## Batch log

| Date | Batch | Commit / PR | Validation | Outcome |
|---|---|---|---|---|
| 2026-12-07 | Repository setup | `cloud-work` | Archive SHA matches `main`; roadmap committed | Complete |
| 2026-12-07 | Batch 1 security hardening | `5c4430b2decc49a65a883f4c0102a6af63570c03` | Local TypeScript syntax transpilation and `git diff --check` pass; full tests/build not yet run because dependencies are not installed and DNS is unavailable | In progress — media privacy, full route audit and remote CI remain open |
| 2026-12-07 | Batch 1 CI checkpoint | PR #1 / `40383a1` | [CI run 47780944522](https://github.com/Soft-Nation-dev/chatpilot.getchurnshield/actions/runs/47780944522): all three jobs passed | Validated prior head; not merged |
| 2026-12-07 | Social account tenant ownership | PR #1 | Five regression tests added; new CI pending | Implemented; do not mark complete until validated |
| 2026-12-07 | Batch 1 phone-policy reversal and privilege boundaries | PR #1 | Prior head 2adc0f8 CI passed; fresh CI required | Default deny for agents; no blanket database grant; sensitive company operations role-restricted; OAuth owner revalidation and token binding implemented |
| 2026-12-07 | Tenant media and legacy leads | PR #1 | New CI required | Configured origin and company path checks, bounded PDF fetch, scoped legacy lead history/mutations, default-off cold outreach, chat sender redaction |
| 2026-12-07 | Bidirectional gateway auth and outbound media | PR #1 | New CI required | WB routes require service auth, authenticated health check, media allowlist and redirect/size limits; deploy preflight checks configuration before migration |
| 2026-12-07 | Tenant-bound signing and publication | PR #1 | New CI required | Property/media signatures restricted to tenant paths, source PDFs cannot become public, content publisher requires owned registered images, privileged publication restricted |
| 2026-12-07 | Group 1 documentation and Group 2 assessment | `942845d` / `a985cc5` | Repository source review; merge workflows 47808642856, 47808642835 and 47808642948 succeeded | Added `docs/implementation/01-security.md` and `02-authentication.md`; confirmed Group 2 OTP plaintext storage, weak randomness, missing cooldown/attempt limits, account enumeration, non-atomic reuse, shared deletion/recovery OTP fields, and missing password-reset token-version increment. |

| 2026-12-07 | Group 2 OTP hardening checkpoint | Draft PR #2 / `5833e91` (current code checkpoint) | CI run 47820297227 pending at last check | Added purpose-scoped OTP challenge table/migration, secure OTP helper, password recovery and company-deletion challenge separation, generic recovery response, bounded attempts/expiry/cooldown, token-version increment, configurable delivery sender and focused tests. Not merged, deployed or production-verified; refresh-token review, encryption-key separation, WhatsApp credential encryption, full log audit and race-safe resend validation remain open. |
| 2026-12-07 | Group 2 encryption and log-hardening checkpoint | CI run `47821367518` / commit `00df88f` | API tests + build passed; WB tests + build passed; frontend build passed | Added versioned data-key encryption with legacy v1 read support, AES-GCM encryption of Baileys credentials/Signal keys, serialized OTP resend issuance and selected WhatsApp log redaction. PR #2 remains draft/unmerged; deployment secrets and live migration/session verification remain outstanding. |
| 2026-12-07 | Group 3 deployment guard and health checks | `22ed013` / `1c56971` / `536ad6b` / `07ab490` / `23f25ed` | Previous API/WB/frontend checks passed in 47821367518; new infrastructure CI pending | Added secret preflight before migration, Redis/API/WB health checks, healthy dependency gating and CI validation for shell scripts/Compose. Staging, backup/restore, rollback and monitoring remain open. |
| 2026-12-07 | Group 3 release safety checkpoint | `979cafa` / `0d9d234` | CI pending | Added atomic extraction and application rollback attempt for WB/API/internal gateway health failures. DB migrations are not rolled back; test this only in staging before production use. |
| 2026-12-07 | Group 3 CI validation | Run `47822399567` | API, WB, frontend and infrastructure jobs all passed | Shell syntax, Hostinger Compose validation, API tests/build, WB tests/build and frontend build passed. No live Hostinger deployment or restore test was performed. |
| 2026-12-07 | Group 4 gateway lifecycle checkpoint | `3e91f2f` / `2783d68` / `f563885` / `622deab` / `f91158f` / `41c9713` | Latest CI pending | Removed fake pairing fallback, serialized session creation, deduplicated reconnect timers, added durable auth-state flush and Nest graceful shutdown, and added lifecycle tests. Delivery idempotency/retries and live reconnect validation remain open. |
| 2026-12-07 | Group 4 receipt and stale-socket checkpoint | `806eca2` / `c9a7b78` / `3e4f49d` | New CI pending | Process all eligible outbound receipts; ignore superseded socket connection/message events; add regression tests. Durable outbound idempotency and retries remain open. |
| 2026-12-07 | Group 4 stale event ownership follow-up | `e7d2d88` / `8cf0b22` | CI not yet confirmed; focused regression test added | Guard credential updates, message upsert/cache writes and delivery receipts against superseded sockets. Validation pending. |

| 2026-12-07 | Group 4 reconnect preservation | `3e07240` / `1bf10525` | Prior head CI 47825360015 passed; new CI pending | Ordinary connect requests no longer log out inactive sessions; regression test added. Live reconnect and durable delivery work remain open. |

| 2026-12-07 | Group 5 extraction checkpoint | `a0ff1ad` / `81f283f` | CI pending | Exact image ordering, conservative association, preserve existing mappings and null facts; partial. See `docs/implementation/05-property-media.md`. |

| 2026-12-07 | Groups 6–10 initial checkpoints | `1fff814`, `d8fcd6a`, `d8d5e38`, `6f1bb97`, `2b8e564` | CI pending | Follow-up reporting, exclusive allocation, partial publication checkpoints, billing repository path assessment and dependency audit baseline. All groups remain incomplete; see individual records 06–10. |

| 2026-12-07 | Group 9 billing implementation | `7ca99d9`, `3182699`, `373becd`, `39386ec`, `97c886b`, `be7b6d8`, `312391f`, `99e2c9a`, `d6516a2`, `5fad601`, `62d158e`, `87aa12f`, `d2cee24`, `e81d7e1`, `9541cce`, `7266f6b`, `7e1e1d8`, `d5b9687`, `b0dbf44`, `0abf879`, `c737168`, `e957b3e`, `5cd0dc4`, `dd94779`, `b2d810f`, `044f765`, `cbb025d` | CI pending | Plan catalogue, ledger, hosted checkout, signed provider verification, idempotent settlement, owner billing UI and admin billing cycle implemented. Live provider setup and plan-entitlement enforcement remain open. See `docs/implementation/09-billing-admin.md`. |

| 2026-12-07 | Group 5 extraction status and failure handling | `c4014c0`, `34c4446`, `c7e2202`, `5658a3b`, `62a2db7`, `c0abd5d`, `04b49d2`, `18a41e1` | CI pending | Persist extraction lifecycle, mark unreadable PDFs failed instead of successful zero-result, expose failure in Media Library and reset status during reindex. Durable idempotency, mixed fixtures and cleanup remain open. |
| 2026-12-07 | Group 8 owner-controlled automatic publishing | `cb788d0`, `d4c900f`, `a2b589e`, `8093edc`, `9013df3`, `eba726f`, `303a68b`, `2a01449`, `dd97d1a` | CI pending | Added OFF-by-default owner-only toggle; scheduled drafts are auto-approved only when enabled. Managers may still edit schedule settings without altering the toggle. Regression test added. |

| 2026-12-07 | Group 2 refresh rotation | `ab4e76d`, `4863826`, `edac6c2`, `d848d16`, `5122b24`, `847959c`, `d9e4166` | CI pending | Added refresh-token digest storage, JTI rotation, replay detection and token-family invalidation, one-time legacy upgrade and hash clearing on revocation/password reset; regression tests added. Cookie/storage review and production rollout remain open. |

| 2026-12-07 | Group 2 login-family hardening | `608ee3c`, `dcc5025` | CI pending | Fresh login now increments token version and replaces the prior refresh-token family atomically, avoiding treating a prior device token as replay of a new login. Current model is one active refresh session per user; multi-device support remains a product decision. |

| 2026-12-07 | Group 4 outbound acknowledgement | `b47a4e0`, `a9ccf5a` | CI pending | Outbound messages are only persisted after gateway acknowledgement; failed/null send responses now throw and are not recorded as successful. Regression tests added. Queue idempotency, delivery receipts and live reconnect checks remain open. |

| 2026-12-07 | Group 3 backup/restore tooling | `773fc59`, `c4dc063`, `13da84e`, `d03cfd6`, `9da25d2`, `30d6ccc`, `3159d30`, `f9dfde3`, `f3e5777`, `de2e2c9`, `7a0fcc5`, `ec00c7a`, `ba8b7ee` | CI pending | Added age-encrypted PostgreSQL/Redis backup scripts, checksum validation, guarded empty-staging PostgreSQL restore and runbook. No production backup or restore executed; staging, R2 and owner-approved retention remain open. |

| 2026-12-07 | Group 4 delivery receipt states | `49788ff`, `18f7da8`, `d23f9df`, `43dc64f`, `6a1ebfb` | CI pending | Added sent/delivered/read columns, backfilled existing acknowledged messages, and made webhook receipt transitions monotonic. Durable send idempotency and retry/backoff remain open. |

| 2026-12-07 | Group 6 tool deduplication | `aaf1764`, `f4a42ad`, `9700775` | CI pending | Added per-turn argument-hash cache so concurrent identical AI tool calls execute once; ambiguous rejected calls are not retried within the turn. Durable cross-job idempotency remains open. |

| 2026-12-07 | Group 9 billing read-access fix | `0153eb1`, `1b0192e` | CI pending | Current billing endpoint now enforces owner-only access; manager/agent regression tests added. Public plans and signed provider webhooks remain unaffected. |

| 2026-12-07 | Group 8 Meta webhook deduplication | `f9ff379`, `4d6f884` | CI pending | Social event insert and post comment counter increment are now atomic; duplicate deliveries no longer inflate comment counts; regression tests added. |
| 2026-12-07 | Group 2 invitation and session concurrency | cloud-work | Regression coverage added, CI pending | Conditional activation and token issuance share a transaction. Session creation checks active status and the authenticated token version. Real database concurrency and staging acceptance remain open. |
| 2026-12-07 | Groups 3 and 10 restore validation | cloud-work | CI pending | Enforce empty application schema and transactional PostgreSQL restore. CI exercises an encrypted synthetic round trip and nonempty rejection, and checks each shell script individually. Staging and retention decisions remain open. |
| 2026-12-07 | Groups 1 and 4 tenant-bound delivery receipts | cloud-work | CI pending | Propagate gateway session identity into receipt writes and remove sensitive fields from selected gateway logs. Deploy gateway before API in staging to preserve receipt compatibility. |
| 2026-12-07 | Group 9 exact payment verification | cloud-work | CI pending | Removed whole-naira rounding from Flutterwave verification and added a one-kobo underpayment regression. No provider transaction was initiated. |
| 2026-12-07 | Group 3 rehearsal compatibility | Run 47841563825 | Initial rehearsal failed | Runner used a newer PostgreSQL client whose dump requested an unsupported transaction_timeout setting on PostgreSQL 15. Pin the CI client to the rehearsal server major version. |
| 2026-12-07 | Groups 2 and 6 AI privacy and deduplication | cloud-work | CI pending | Removed sensitive reply/prompt logging in two execution paths. Equivalent JSON arguments now share the same per-turn execution key across property ordering. Cross-job replay remains open. |
| 2026-12-07 | Group 3 runner compatibility | Run 47841920616 | Client package unavailable on hosted runner | Execute rehearsal scripts inside the PostgreSQL 16 image, with its matching client and synthetic data. |
| 2026-12-07 | Groups 1 and 7 connected-source ownership and recovery | cloud-work | CI pending | Restrict social credential lookup by company and platform and preserve scan checkpoints on partial comment retrieval. |

| 2026-12-07 | Group 9 first monthly invoice | cloud-work | CI pending | Add invoice-linked checkout, partial credit, duplicate-callback protection and full-payment activation across Solo, Agency and Enterprise. Historical ambiguous references require reconciliation. |
| 2026-12-07 | Groups 9 and 10 invoice integration | cloud-work | CI pending | Exercise both installments and duplicate callbacks through BillingService on disposable PostgreSQL for all three monthly plans. |
| 2026-12-07 | Group 8 publication concurrency | cloud-work | CI pending | Guard provider calls and edit/delete during publication; interrupted claims require provider reconciliation. Suppress unreadable v2 ciphertext in comment display. |
| 2026-12-07 | Group 5 property edit provenance | cloud-work | CI pending | Add an optional manual-edit timestamp and preserve curated rows during PDF matching and reconciliation. Older imported rows lack a reliable edit history. |

The integrated build at `844177f` passed all seven jobs in [run 47844061717](https://github.com/Soft-Nation-dev/chatpilot.getchurnshield/actions/runs/47844061717). Its API suite passed 208 tests, including invoice settlement on PostgreSQL for all three plans. Production dependency audits were advisory-only: API 38 high / 3 critical, WB 20 high / 2 critical, frontend 17 high / 3 critical. These findings require dependency remediation and revalidation before release.

| 2026-12-07 | Groups 1, 2 and 10 runtime dependencies and authentication | cloud-work | CI pending | Upgrade gateway Baileys to 7.1.1, update locked packages, block critical production audit findings, and exercise concurrent invitation acceptance on PostgreSQL. Test the gateway upgrade with a controlled staging session before release. |

Run [47912740345](https://github.com/Soft-Nation-dev/chatpilot.getchurnshield/actions/runs/47912740345) reported zero critical production dependency findings in each application. API has 21 high and 35 moderate, WB has 5 high, and frontend has 4 moderate. High findings in framework and Prisma dependency chains remain release review items.

| 2026-12-07 | Group 6 durable AI action receipts | cloud-work | CI pending | Reserve booking, cancellation and media actions by inbound message and canonical tool call across worker retries. Store completed results encrypted. Ambiguous outcomes require reconciliation. |

| 2026-12-07 | Group 4 durable queued-send acknowledgement | cloud-work | CI pending | Reserve outbound operations across retries and atomically record acknowledgements and history. Uncertain sends require reconciliation. |
| 2026-12-07 | Group 10 dependency compatibility | Run 47912740345 | Prisma generation failed on mismatched CLI/client | Align Prisma versions per application, upgrade adm-zip and remove the unused direct gateway link-preview dependency. Revalidate builds and dependency audits. |

| 2026-12-08 | Groups 1, 2 and 4 security and CI repair | cloud-work | Previous API run 47913751522 failed | Move the outbound claim into the queued-send path and let PrismaPg own its connection pool. Require manager/owner for property deletion, enforce tenant ID in the delete, and omit personal tool arguments from AI tool logs. |

| 2026-12-08 | Group 2 team membership | cloud-work | PostgreSQL concurrency test added | Serialize owner changes, recheck active owner authority, protect the last owner and invalidate sessions when role or contact visibility changes. |

## 8 December release review

| Group | Branch implementation and remaining evidence |
| --- | --- |
| 1 Security | Owner-only billing and workspace-scoped property deletion implemented. Complete nested-resource authorization tests and private-media checks across two staging tenants. |
| 2 Authentication | Owner changes serialized and invitation credentials digested. Browser refresh-token storage, full log review and migration acceptance remain open. |
| 3 Infrastructure | Encrypted disposable PostgreSQL restore covered in CI. Staging restore, rollback rehearsal, backup retention and monitoring acceptance remain open. |
| 4 WhatsApp | Queued replies and follow-ups reserve outbound parts. Verify device reconnect and reconcile sends that lost their provider acknowledgement. |
| 5 Property media | Extraction failures and manual edits have explicit handling. Mixed PDFs, job-wide limits, historical edits and orphan cleanup remain open. |
| 6 AI automation | Booking, cancellation and property-media actions use persistent receipts. Unknown provider outcomes require reconciliation. |
| 7 Buyer Finder | Scans recover persisted pending comments from eligible accounts. Retried qualification resumes allocation. Opt-outs, provenance and exhausted retries remain open. |
| 8 Social publishing | Duplicate Meta events and concurrent publication are guarded. Interrupted external publications need provider verification before retry. |
| 9 Billing | Both setup installments credit one first monthly invoice for all three plans. Sandbox settlement and feature-entitlement enforcement remain open. |
| 10 Final validation | Production audits reported 20 high API findings and 5 high gateway findings on 8 December. Remediation, load checks and release acceptance remain open. |
