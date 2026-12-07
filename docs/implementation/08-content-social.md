# Group 8 — Content and social automation

Partial; CI pending. Commit 6f1bb97 checkpoints each successful platform ID before proceeding to the next platform and avoids revoking newly public media after a confirmed partial publish. Commits cb788d0, d4c900f, a2b589e, 8093edc, 9013df3, eba726f, 303a68b, 2a01449 and dd97d1a add an owner-only automatic-publishing toggle, default OFF, and make scheduled generation auto-approve only when the owner explicitly enables it. Managers can still edit schedules without changing the owner-only toggle. Regression coverage added. External success followed by database failure and concurrent publish requests still require reconciliation/idempotency; webhook event persistence/deduplication, Meta eligibility, timezone audit history and production verification remain open. No external calls performed.


## Meta webhook duplicate-count fix

Commits `f9ff379` and `4d6f884` address a duplicate-delivery accounting bug. Previously, the webhook handler incremented a content post's `comments_count` before attempting the unique social-event insert. A repeated Meta delivery could therefore be rejected as a duplicate while still incrementing the counter again. The event insert and comment-count increment now run in one database transaction; a unique-key conflict rolls back the counter update, and queue work is created only for a newly persisted event. Regression tests cover first delivery, duplicate delivery and direct messages. CI validation is pending.
