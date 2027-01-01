# Group 7 — Buyer Finder and legacy Leads

## Pilot spending policy — 1 January 2027

Removed location-based budget partitioning. Searches and comment collection now
receive the configured per-request allowance regardless of the number of selected
states. State/kind fields in the request ledger remain reporting metadata only.
The account-wide daily/monthly caps, provider-credit checks, confirmed-cost
reconciliation and durable request deduplication remain enforced. This does not
enable scheduled public scraping or outreach, and no paid scrape is needed to test it.

Customer quotas are intentionally unrestricted for this early pilot. Future usage
restrictions must be customer-based, not location-based, with explicit allowance
settings and attribution for the requesting company. Shared city/post results must
remain reusable without charging every receiving company for the same Actor run.
No new customer quota amount has been invented or enabled in this change.

### Scan recovery follow-up

The smaller $0.50 daily cutoff still interrupted collection after location quotas
were removed. Pilot defaults now use the same $4 daily/cycle ceiling and a $0.25
request ceiling, retaining verified Free-plan checks and no automatic outreach.
Eight Jan 1 requests reserved at $0.02 never started: the complete provider run
inventory was checked, their records retained as `not_started` with zero charge,
and their old keys archived so a user-requested scan can try again. The prior
rows and environment are backed up under `/opt/churnshield/backups/` on the VPS.
No paid scrape was launched for this repair.

Explicit rejected starts now release reservations; ambiguous starts still fail
closed. Inaccessible `no_items` results no longer abort other comment targets.
Unexpected errors still retain retryable checkpoints. Partial coverage is shown
as partial, with operational details collapsed in the customer interface.

Partial, CI pending. Commits d8fcd6a and d8d5e38 enforce one recipient per candidate under the existing advisory transaction lock, including previous allocations to companies no longer eligible. Regression test added. Existing duplicate allocations are not modified. Shadow allocations count toward exclusivity pending owner review. Cold outreach remains disabled. Scan recovery, opt-out, provenance and cross-candidate deduplication remain open.

Connected-source reads now verify the owning company and platform before using a stored social credential. Partial comment pages can be ingested, while a failed page leaves the post and account scan checkpoints eligible for retry. Interrupted queue dispatch, opt-out and provenance review remain open.

A retried qualification job now resumes the allocation of an already classified, qualified candidate. The existing allocation lock and prior-allocation lookup protect exclusivity. This covers interruption between the classification commit and allocation. Each scan also retrieves up to 250 pending comments from eligible accounts, oldest first, so an interruption before Redis dispatch can be recovered on a later scan. Exhausted queue retries still require operator review.
