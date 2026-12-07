# Group 4 — WhatsApp gateway reliability

**Status:** Partial implementation committed; CI passed at 8686afd; not merged or deployed  
**Working branch:** `cloud-work`

## Objectives

Stabilize the existing Baileys gateway without migrating to the official WhatsApp Business API. Prevent duplicate socket creation, make pairing codes truthful, preserve valid authentication state during transient failures, persist credentials before shutdown, and improve delivery/retry lifecycle behavior.

## Issues identified

- Pairing-code request failures generated a random fallback code that was not issued by WhatsApp, creating false pairing information.
- Reconnection callbacks could schedule repeated timers for one session, and overlapping manual/reconnect calls could create multiple sockets for the same company.
- Persisted auth-state writes were debounced but had no explicit flush operation.
- Process SIGTERM/SIGINT handlers called `process.exit(0)` directly, bypassing Nest lifecycle hooks and risking loss of the final credential write.
- Existing gateway code still needs broader delivery idempotency, retry/backoff, message status, media-limit and stale-socket lifecycle work.

## Changes implemented so far

- Removed the fabricated fallback pairing code. On a real pairing-code request failure, the gateway now clears any stored code and reports that no valid code was issued.
- Added a per-session creation-promise lock so concurrent calls reuse one in-flight session creation or an existing active session.
- Added one reconnect timer per session and clears it when the connection opens or a session is removed.
- Added an explicit auth-state `flush` method that cancels the debounce timer and persists the latest encrypted creds/keys immediately.
- Added `SessionManager.onModuleDestroy()`: it clears reconnect timers, closes socket transports without logging the WhatsApp account out, flushes auth state and clears in-memory maps.
- Enabled Nest shutdown hooks for SIGTERM/SIGINT and removed the direct process-exit signal handlers.
- Added tests for concurrent session creation, active-session reuse and credential flush/socket close on shutdown.

## Files modified

- `WB/src/whatsapp/session-manager.ts`
- `WB/src/whatsapp/session-manager.spec.ts`
- `WB/src/whatsapp/helpers/prisma-auth-state.ts`
- `WB/src/main.ts`

## Architecture and implementation decisions

Baileys remains the WhatsApp transport. A transient socket close must not delete persisted credentials; only explicit logout/session removal or terminal authentication conditions should remove the session. Graceful process shutdown closes the transport without calling `logout()`, then flushes credentials to PostgreSQL.

The existing AES-GCM session-state encryption from Group 2 remains required. The gateway must receive `WHATSAPP_SESSION_ENCRYPTION_KEY` before initializing persisted auth state.

## Database migrations and compatibility

No Group 4 database migration was added. Session records remain in the existing `whats_app_session` table. Existing plaintext records are read through the Group 2 compatibility path and re-saved encrypted on load; no session reset or production data mutation was performed.

## Environment variable requirements

- `WHATSAPP_SESSION_ENCRYPTION_KEY`: dedicated random secret, minimum 32 characters, distinct from JWT/OTP/data keys.
- Existing `WEBHOOK_URL`, `chatPilot_API_KEY` and database configuration remain in use.

## Tests performed and actual results

Focused lifecycle tests were added to `session-manager.spec.ts`. CI run 47823122880 completed successfully at 8686afd77bfe178f96299c7872088883171a1891. The preceding CI run `47822399567` passed the prior WB test/build and API/frontend/infrastructure jobs; the latest lifecycle changes require a fresh run.

No live WhatsApp session was reset, logged out or re-paired. No production gateway deployment was performed.

## Commit references

- Encrypted auth-state flush: `3e91f2f`
- Session creation lock, reconnection timer and fake pairing fallback removal: `2783d68`
- Nest shutdown hooks: `f563885`
- Lifecycle tests: `622deab`
- Flush even if socket close fails: `f91158f`

## Remaining issues and blockers

- Add delivery idempotency keys and durable retry/backoff with correct terminal delivery states.
- Verify that failed sends are never recorded as successful.
- Review all stale socket/heartbeat/timer cleanup paths.
- Add end-to-end reconnect tests for temporary network failure, logged-out sessions and connection conflicts.
- Verify live QR/pairing-code behavior without fake fallbacks.
- Align media types and size limits between ChatPilot and WB.
- Verify graceful shutdown with a controlled test session and confirm encrypted state is persisted and restored after restart.

## Deployment and verification requirements

Do not deploy until the required session encryption key is provisioned. Test with a controlled non-production WhatsApp account. Do not reset, logout or re-pair live customer sessions for validation. Confirm the existing session remains recoverable after a controlled gateway restart.

## Instructions for resuming development

Continue on `cloud-work`. Latest CI passed. Next, test reconnect timer cleanup and credential restore in a disposable environment, followed by message idempotency and delivery-state correctness. Keep Baileys; do not migrate to the official WhatsApp Business API.

## Stale socket event ownership hardening

- Commit: `e7d2d88` (implementation) and `8cf0b22` (regression test).
- Added a single current-socket ownership predicate and applied it before processing credential updates, inbound message upserts (including cache writes) and outbound delivery receipts.
- This closes a gap where the later message handler rejected a superseded socket, but the event listener could already have written stale message content into the message cache.
- Added a focused unit test for active, stale and missing-session socket ownership.
- **Validation pending:** the first CI run (`47824684963`) was cancelled while a later documentation commit updated the same pull-request branch; its WhatsApp job did not reach dependency installation. A fresh run is required. Do not treat the change as tested until the WB suite/build pass.
- No deployment, production session reset, logout or credential rotation was performed.

## Completion status

**Implemented:** partial. **Tested:** lifecycle tests added; latest CI passed. **Merged:** no. **Deployed:** no. **Production-verified:** no. Group 4 remains in progress.

## Receipt and stale-socket checkpoint

- Commits: 806eca2, c9a7b78, 3e4f49d.
- Files: WB/src/whatsapp/session-manager.ts and session-manager.spec.ts.
- Process every eligible outbound delivered/read receipt, skip invalid/unsupported updates, await connection handler errors, ignore superseded socket connection and message processing events.
- Added two regression tests; execution pending CI. No migration, environment change or production deployment.
- Remaining: stale credential/cache event audit, durable send idempotency, retry persistence, monotonic delivery state, reconnect integration tests, media limits and takeover race.

## Reconnect preservation checkpoint

- CI 47825360015 passed at dde1cdff, resolving the earlier stale-event CI uncertainty.
- Commits 3e07240 and 1bf10525 remove destructive logout on ordinary connect requests and add a regression test. The manager now handles reuse/replacement through its existing lock.
- New CI pending. Live reconnect/restore and durable delivery idempotency remain open. No production operations performed.


## Outbound acknowledgement checkpoint

Commit `b47a4e0` changes ChatPilot to persist an outbound message only after the WhatsApp gateway returns a message ID. A null/failed gateway response now raises a service-unavailable error instead of creating a misleading outbound history row. Regression tests cover both failed and acknowledged sends.

Still open: durable caller-supplied idempotency keys across queue retries, provider receipt/delivery-state reconciliation, retry/backoff policy, media parity, human-takeover race coverage and live reconnect/restore verification.


## Delivery receipt state checkpoint

Commits `49788ff`, `18f7da8`, `d23f9df`, `43dc64f` and `6a1ebfb` add persisted outbound `sent`, `delivered` and `read` states. The gateway's receipt callback now updates all supported states; transitions are monotonic so a late lower-level receipt cannot downgrade a delivered/read message. Existing outbound rows with a WhatsApp ID are backfilled to sent/read during migration. Regression tests cover transition ordering.

Receipt updates carry the originating session ID. API-side message updates are limited to contacts belonging to that session's company. Tests cover the gateway payload and database predicates. Selected media and message-handler logs no longer include private media URLs, contact numbers or raw inbound message objects. Durable sends and reconnect acceptance remain open.

Queued chat replies now reserve each outbound part by inbound message ID, and follow-ups reserve each part by contact, activity time and stage. The gateway acknowledgement and the corresponding history entry are recorded in one transaction. Repeated confirmed operations return without sending again. An interrupted operation with unknown delivery remains reserved for reconciliation. The PostgreSQL CI test uses a mocked gateway; controlled device reconnect and ambiguous delivery recovery are still outstanding.
