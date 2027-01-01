# Buyer Finder

Buyer Finder reads high-intent property enquiries from each company's connected
Facebook Pages and Instagram professional accounts, classifies them, and keeps
those opportunities exclusive to the company that owns the social account.
Public discovery runs alongside connected Meta sources. Connected-source
opportunities remain exclusive to their owning company; public opportunities
are allocated to one eligible company for review only.
It reuses the existing Leads, Contacts, WhatsApp, AI routing, PostgreSQL, Redis,
and BullMQ infrastructure.

## Safety model

Buyer Finder has separate controls for connected accounts and paid fallback:

1. `BUYER_FINDER_ENABLED=true` permits Buyer Finder jobs and connected Meta
   account reads globally.
2. Each company must enable Buyer Finder in its dashboard settings.
3. `BUYER_FINDER_PUBLIC_ENABLED=true` plus `APIFY_TOKEN` permit credit-limited
   public discovery. Keep the separate legacy `SCRAPING_ENABLED=false` to prevent
   older sourcing jobs consuming credits outside Buyer Finder's limits.
4. Public discovery is manual-only by default. `Scan now` discovers sources when
   due and then scans their posts/comments. Set `BUYER_FINDER_APIFY_SCHEDULED=true`
   only when scheduled credit consumption has been approved.

The public fallback cannot call an Apify Actor unless all three relevant controls
are present. New company settings default to disabled and shadow mode.

Meta access tokens remain encrypted in `social_accounts`; Buyer Finder stores
only the account relationship and never copies a token into its own tables.

In shadow mode, candidates are visible for review but WhatsApp/profile outreach
actions are blocked by the API. The pilot currently enforces shadow mode on the
server even if a client submits a different value.

## Scheduled work

- Connected-account sync and public fallback discovery: Mondays at 02:15 UTC.
- Recent post and comment scan: every 30 minutes.
- Qualification: one BullMQ job per new, deduplicated comment.
- Queue concurrency: one, preventing duplicate allocations inside one deployment.
- Allocation also uses a PostgreSQL advisory transaction lock and serializable
  isolation, preventing duplicate/excess allocation across multiple workers.
- Scan and discovery jobs retry up to three times with exponential backoff and
  persist each attempt for the dashboard status panel.

Connected sources are read through the Meta Graph API using the company's Page
token. Owned-source candidates are allocated only to that company. Each account
gets one paginated backfill of up to 100 posts from the previous 90 days. Later
scans fetch up to 25 posts since the prior successful scan, with a small overlap
to prevent timing gaps. Recent posts stay eligible for comment checks for seven
days. Posts, comments, and candidates are deduplicated in PostgreSQL.

Transient Meta/API and rate-limit failures do not complete the backfill. The
source remains retryable on a later scheduled run, while invalid/expired tokens
remain blocked until the account is reconnected.

## AI routing

Buyer Finder uses the dedicated `buyer-finder` workload. Its provider order is:

1. Cloudflare AI
2. Groq

Gemini is deliberately excluded so its quota remains available for live chat.
Deterministic intent rules remain available if both providers are unavailable.

## Free-credit public pilot (December 2026)

The backend token check on December 21 found `APIFY_TOKEN` missing or empty.
Do not run an Actor just to test configuration. Unit tests use mocks and spend
no credits. A real source-quality check is intentionally left to the operator.

Apify advertises $5 usage per monthly cycle on Free, without pay-as-you-go:
https://apify.com/pricing. This is shared account usage, not $5 per customer.

Pilot defaults reserve at most $0.25 per Actor request and $4 per actual Apify
billing cycle. The daily ceiling is also $4, so there is no smaller daily or
per-location bottleneck. This is a shared account allowance, not a customer quota.
Stable provider charges replace reservations after reconciliation; explicit
HTTP 400/401/403/404/422 start rejections release reservations. Ambiguous starts
retain reservations until an operator verifies whether a run exists.
The runner also checks current account-wide usage, including other apps.
These are application request allowances, not a guarantee of exact provider
charges: Actor pricing models, storage and dataset reads differ. The verified
Free plan is the final no-pay-as-you-go boundary. Paid accounts fail closed
unless `BUYER_FINDER_APIFY_ALLOW_PAID=true` is explicitly configured.

Deployment/setup:

1. Apply migration `20261221120000_buyer_finder_apify_requests` through the normal
   backend release. Do not reset existing Buyer Finder tables.
2. Create/use an Apify **Free** account. Copy the token from its API integration
   settings into `APIFY_TOKEN` in the VPS environment, never the frontend or Git.
3. Keep `COLD_OUTREACH_ENABLED=false`, `BUYER_FINDER_APIFY_ALLOW_PAID=false` and
   `BUYER_FINDER_APIFY_SCHEDULED=false`. Enable `BUYER_FINDER_ENABLED` and
   `BUYER_FINDER_PUBLIC_ENABLED` only after the token is installed. Leave the
   unrelated legacy `SCRAPING_ENABLED=false`.
4. For a small pilot use one state, `BUYER_FINDER_MAX_ACCOUNTS_PER_STATE=2`,
   `BUYER_FINDER_BACKFILL_POST_LIMIT=5`, `BUYER_FINDER_INCREMENTAL_POST_LIMIT=5`,
   and `BUYER_FINDER_MAX_COMMENTS_PER_POST=10`. Post limits also affect connected
   scans; leave existing higher values if preserving their coverage matters.
5. Reload the deployment environment/restart the API through the deployment
   workflow. Verify the dashboard shows the manual public pilot, then the owner
   can click **Scan now**. Manual scan requests coalesce within five minutes.

Reaching the shared cycle ceiling is not proof there are no buyers. The Free
account check remains enforced; no paid plan, scheduled scraping or outreach is
enabled by these larger request allowances. Discovery refreshes weekly.

Billing later needs no rewrite: approve a paid Apify plan, set
`BUYER_FINDER_APIFY_ALLOW_PAID=true`, and set explicit monthly/daily/per-run
budgets. Scheduling and outreach are separate controls; do not enable either
implicitly when changing billing.

### Durable requests and recovery

`buyer_finder_apify_requests` stores request identity, Actor, remote run/dataset
IDs, status, item cap and budget reservation; no token is stored there.
BullMQ retries reuse a saved run and dataset. Failed, aborted, still-running,
timed-out runs and unexpected dataset errors are not accepted as successful empty
scans. Known `no_items` rows are treated as inaccessible sources, not buyers or
successful empty comment reads: continue to other posts and retain their results.
The inaccessible post checkpoint stays unset, and its saved dataset prevents a
duplicate paid retry. Partial coverage is visible in collapsed scan details.
Read results in bounded pages. Failed account scans retain checkpoints;
already saved comments still enter qualification.

An ambiguous start (provider accepted it but response/database write failed)
stays `starting` with no remote ID. Do not delete that reservation or blindly
rerun it. Reconcile the Actor/timestamp in the Apify console, attach the known
run/dataset ID under operator control, then retry the original job. If the run
cannot be identified, retain the reservation and review before a fresh scan.
No automatic system can guarantee exactly-once start across that network gap.

Only reviewed Apify-maintained Actors are allowed, including the public Facebook
Groups Scraper. Inputs target public Facebook pages/posts/groups and public
Instagram accounts/posts; private accounts/groups, login URLs and off-platform
URLs are excluded. Do not supply cookies or
credentials to bypass access restrictions. Review platform terms and data
retention obligations before expanding collection. Public enquiries are not
consent to automated WhatsApp outreach.

Source checks: Actor input contracts are documented at
https://apify.com/apify/facebook-search-scraper/input-schema and
https://apify.com/apify/facebook-comments-scraper/input-schema.

## Lagos shadow pilot

1. Deploy the migration and application with global flags set to `false`.
2. Open Buyer Finder and select Lagos.
3. Enable discovery and leave Shadow review on.
4. Confirm the client's Facebook/Instagram accounts show as healthy sources.
5. Set `BUYER_FINDER_ENABLED=true` to scan connected accounts.
6. Only if public fallback is wanted, add `APIFY_TOKEN`, verify the Actor IDs,
   and set `BUYER_FINDER_PUBLIC_ENABLED=true` (not the legacy scraping switch).
7. Review the first 100 candidates for accuracy, duplicates, source quality, and
   cost before disabling Shadow review.

The discovery switch saves immediately. Receiving companies get an in-app
notification for each newly allocated high-intent candidate. Reviewers can mark
results as Contacted, Dismissed, Wrong Match, or Do Not Contact; the latter two
are stored as auditable feedback events.

Recommended pilot limits:

- 15 monitored accounts per state
- 100 posts for the one-time 90-day backfill
- 25 posts per incremental scan
- revisit active posts for seven days
- 50 comments per eligible post
- one allocated company per candidate
- 25 user-initiated outreach actions per day

## Required backend environment variables

```env
SCRAPING_ENABLED=false
BUYER_FINDER_ENABLED=false
BUYER_FINDER_PUBLIC_ENABLED=false
APIFY_TOKEN=
APIFY_FB_COMMENTS_ACTOR=apify/facebook-comments-scraper
BUYER_FINDER_MAX_ACCOUNTS_PER_STATE=15
BUYER_FINDER_BACKFILL_DAYS=90
BUYER_FINDER_BACKFILL_POST_LIMIT=100
BUYER_FINDER_INCREMENTAL_POST_LIMIT=25
BUYER_FINDER_SCAN_OVERLAP_HOURS=2
BUYER_FINDER_COMMENT_MONITOR_DAYS=7
BUYER_FINDER_COMMENT_RESCAN_HOURS=2
BUYER_FINDER_ACTIVE_POST_RESCAN_LIMIT=25
BUYER_FINDER_MAX_COMMENTS_PER_POST=50
```

Do not place the Apify token in GitHub source files or frontend environment
variables. Store it only in the backend deployment secret store.

## Shared city collection safeguards (December 28, 2026)

- Public collection is shared across clients, not executed once per subscriber.
  Daily source/post-search request keys are independent of company and button
  click; successful sources are skipped for the rest of that UTC day. A city
  collection may require several bounded Actor calls, not literally one API call.
  Page discovery is cached weekly; comment-collection keys are permanent per post.
  Broad page discovery runs after city-post/comment collection so it cannot spend
  the whole pilot allowance before buyer comments are collected. Newly discovered
  pages become available on the next scan. A small budget can leave some sources
  incomplete; saved results remain available and limits are never raised silently.
- City search terms and source order rotate deterministically by day, so all
  customers share the same rotation. Rivers searches use Port Harcourt. Lagos,
  Abuja and Enugu use their own city names. Public Facebook searches are prioritised
  in the free pilot; connected Instagram collection continues separately.
- City-post search automatically discovers public group links. Their returned
  posts can be processed immediately; broader group collection begins next day
  to avoid duplicate same-day work. The public-only Groups Scraper is used without
  cookies. No promise is made that every group or every city post is discoverable.
- Public posts require a known timestamp within 48 hours and not in the future.
  This applies to initial collection too. Connected accounts retain their own
  historical backfill policy. Discovery search can return older posts; these are
  rejected before any comment collection or AI call, but discovery itself may
  still have a provider cost.
- Known public posts with a successful comment scan are not harvested again.
  A page listing can still contain an already known post; its ID is checked before
  requesting comments. This saves credit but deliberately misses comments added
  after that first collection. Existing post IDs/source ownership are preserved.
- All fetched comment IDs remain stored, including `filtered` noise. Emoji-only
  praise, prayers, spam and identifiable agent promotions bypass AI. A post with
  no eligible enquiry also skips AI context extraction. Original text is retained
  for audit; emoji-stripped text is used for buyer classification. Short `DM` and
  `price?` enquiries are kept. Rules cannot perfectly identify every spammer/agent.
- Location is grounded in post context, then page name, then a single unambiguous
  source location. Multi-city sources without a clear location stay unallocated.
  This is the enquiry/property location, not a claim about the person's residence.
- Public candidates live in a shared pool. Allocation remains fair and exclusive
  to one eligible company per candidate; sharing the pool does not duplicate the
  same prospect into every customer's inbox. Unclaimed fresh candidates can be
  allocated later without scraping or reclassifying. Connected leads stay private.
- Daily/monthly budgets, shadow review and manual-only activation are unchanged.
  No live Actor was started for automated tests. To measure the pilot, record the
  Apify Usage balance, click Scan now once, wait for completion (including retries),
  and compare the settled provider usage. Reserved budget is not actual billed cost.

Reviewed Actor documentation:
https://apify.com/apify/facebook-groups-scraper and
https://apify.com/apify/facebook-search-scraper/input-schema.

## Buyer-only classification and saved results

### Credit-conscious reach (December 2026)

- A shared daily city search now rotates three broad/category/neighbourhood
  phrases, with a total retained cap of 24 posts. Provider item and dollar caps
  remain authoritative; those figures are ceilings, not promised results.
- Public posts are ranked by relevance, explicit location, age and bounded
  engagement. Samples span different sellers and avoid duplicate listing text.
  Up to five selected posts per source receive at most 15 comments each, including
  replies. Comment IDs, once-only public scans and the 48-hour rule remain intact.
- Thirty-day qualified-buyer yield prioritises productive sources, with periodic
  exploration. Public search metadata also seeds page sources without a separate
  page-discovery charge. Context extraction uses explicit text instead of an
  extra LLM call; buyer qualification still uses the model and fails closed.
- The daily budget is divided across all enabled target states. At most 35% of
  each state's share goes to discovery; the remainder is protected for comments.
  Individual runs can use smaller caps than the configured per-run maximum.
  Unused state shares are deliberately not borrowed by another city.
- Original reservations remain auditable. A separate confirmed-charge field is
  populated only from an authenticated, fresh terminal-run GET at least 15 seconds
  after completion. Charges round up to cents; unavailable/preliminary costs keep
  the full reservation. Reconciliation never starts Actors. Concurrent reservations
  still use the database advisory lock and account-wide usage guard.
- Compact location feedback shows posts/comments checked, reused scans and budget
  deferral. These are public collection counts, not guaranteed buyers or another
  company's private leads. Only the customer's target states are exposed.
- No paid plan activation, higher credit cap, scheduled public scraping or
  automatic outreach is enabled by this release. Automated tests use mocks.

Migration: `20261231120000_buyer_finder_budget_optimisation` (additive ledger fields).
Provider cost semantics: https://docs.apify.com/api/v2/actor-run-get.

- Comments from the actual post author (including virtual city-search sources),
  copied listing captions and explicit seller advertisements are filtered before
  AI. Their comment IDs and original text stay saved for audit and deduplication.
- Price/location/inspection words in a seller advert do not qualify a buyer. AI
  rejection is respected. Unavailable or malformed classification leaves the
  saved comment pending for bounded retries, never a fabricated score of 8/10.
- Every eligible distinct comment can become a separate saved candidate and
  allocation. The dashboard reads persisted allocations (up to 50 per request),
  so multiple buyers remain after reload. A scan does not guarantee any minimum
  number of genuine buyers. Allocation and feed guards exclude legacy sellers.
- Regression tests use mocked collection/model responses, including several
  buyers beneath one seller post, duplicate comment IDs and the reported seller
  repost. They do not start Apify Actors or consume the scraping allowance.

## Manual scan feedback and clean-slate activation

The Scan now action opens a confirmation explaining saved targeting, potential
credit use and shadow-only behavior. The latest manual request is persisted on
the company's settings; reloading resumes tracking. The status endpoint exposes
only an allowlisted stage, retry attempt and that company's allocation count.
It never returns shared run payloads, provider errors or another tenant's counts.
Results are labelled as allocations during the scan window (including concurrent
work), not as an exact attribution to that run or a count of all buyers found.

Visible stages are queue, source discovery, post/comment scanning, qualification,
automatic retry and completed/incomplete. Manual scans await qualification and
allocation before reporting completion. Qualification IDs survive retries;
scheduled scans keep their existing queued qualification behavior. No synthetic
percentages or guaranteed completion times are shown. Status/results poll while
active, pause in hidden tabs and stop on completion without replacing unsaved
settings or outreach drafts. Duplicate clicks reuse the current active job;
five-minute shared job IDs also coalesce requests across companies.

Migration: `20261226120000_buyer_finder_scan_feedback` (two nullable columns).

For a clean slate, inspect/remove only waiting manual public-scan jobs, preserving
connected-source schedules, qualifications, opportunities and the spending ledger.
Keep `SCRAPING_ENABLED=false` and `BUYER_FINDER_APIFY_SCHEDULED=false`. Set
`BUYER_FINDER_APIFY_NOT_BEFORE_MS` to the next five-minute UTC bucket in epoch
milliseconds before activation. Older manual jobs cannot spend Apify credits even
if retried later; new manual scans are eligible from that bucket onward. A cleared
job is shown as tracking unavailable, never falsely reported as a successful scan.
Do not reset Apify budget reservations to make a fresh test appear cheaper.
