# Group 7 — Buyer Finder and legacy Leads

Partial, CI pending. Commits d8fcd6a and d8d5e38 enforce one recipient per candidate under the existing advisory transaction lock, including previous allocations to companies no longer eligible. Regression test added. Existing duplicate allocations are not modified. Shadow allocations count toward exclusivity pending owner review. Cold outreach remains disabled. Scan recovery, opt-out, provenance and cross-candidate deduplication remain open.

Connected-source reads now verify the owning company and platform before using a stored social credential. Partial comment pages can be ingested, while a failed page leaves the post and account scan checkpoints eligible for retry. Interrupted queue dispatch, opt-out and provenance review remain open.

A retried qualification job now resumes the allocation of an already classified, qualified candidate. The existing allocation lock and prior-allocation lookup protect exclusivity. This covers interruption between the classification commit and allocation. Each scan also retrieves up to 250 pending comments from eligible accounts, oldest first, so an interruption before Redis dispatch can be recovered on a later scan. Exhausted queue retries still require operator review.
