# Group 9 — Subscriptions, Paystack and administration

Status: partial implementation committed; CI, provider sandbox and reconciliation validation pending.

## Commercial source

The owner-supplied GetChurnShield real-estate pricing flyer is the source of truth:
- Solo Realtor: NGN 60,000 monthly; NGN 288,000 for six months; NGN 504,000 annual; NGN 10,000 setup deposit and NGN 50,000 setup balance.
- Agency / Team: NGN 120,000 monthly; NGN 576,000 for six months; NGN 1,008,000 annual; NGN 20,000 setup deposit and NGN 100,000 setup balance.
- Enterprise: NGN 250,000 monthly; NGN 1,200,000 for six months; NGN 2,100,000 annual; NGN 50,000 setup deposit and NGN 200,000 setup balance.
- Six-month term advertises 20% savings with 60% upfront; annual advertises 30% savings with 70% upfront. The remaining 40% / 30% is represented as a separate balance payment.
- Setup balance is described as due after the 24-hour live setup window.
- Advertised providers: Paystack and Flutterwave.

## Repository assessment

Inspected the public `Soft-Nation-dev/Getchurnshield` site and private `Soft-Nation-dev/GetChurnSheild` worker. They are legacy SaaS churn-retention/telemetry projects, not this real-estate automation product, and no reusable Paystack/Flutterwave checkout implementation was found. Do not copy their unrelated MAU pricing or change those repositories as part of this integration.

## Implemented

- Added a tenant-scoped billing transaction ledger and Prisma migration.
- Added a real-estate plan catalogue with the flyer’s monthly, six-month, annual and setup amounts.
- Added payment quotes for monthly (100%), six-month (60%), annual (70%), subscription balance, setup deposit and setup balance.
- Added owner-only checkout and current billing endpoints.
- Added hosted Paystack and Flutterwave checkout initialization.
- Added signed webhook validation and provider-side transaction verification before marking a payment paid.
- Added race-safe pending-to-paid transition; duplicate webhook delivery is idempotent.
- Monthly subscription payment activates a one-month subscription. Six-month/annual upfront payments remain pending until their separately paid 40%/30% balance is verified; then the term is activated.
- Added owner billing page, plan selection, provider selection, transaction history and owner-only navigation.
- Added pricing, quote, checkout and invalid-webhook-signature tests.
- Added provider secret names to `ChatPilot/.env.example`; no secrets were added to source.

## Important interpretation / release gate

The owner confirmed on 7 December 2026 that the setup deposit and setup balance are installments on the same first monthly invoice for every plan. Solo Realtor credits NGN 10,000 + NGN 50,000 against NGN 60,000. Agency / Team credits NGN 20,000 + NGN 100,000 against NGN 120,000. Enterprise credits NGN 50,000 + NGN 200,000 against NGN 250,000. Paying both leaves zero due and activates the month. Six-month and annual plans retain their existing upfront/balance schedule.

Checkout reserves one pending payment per invoice under a workspace row lock. Verified callbacks credit an invoice once in the same transaction as ledger settlement and subscription activation. Owners see total, paid and balance. An ambiguous provider initialization leaves the payment pending for reconciliation. Before rollout, reconcile legacy references without a provable invoice assignment; never guess which term a payment belongs to. No provider credentials are configured or verified in this change; do not run live payments until Paystack/Flutterwave sandbox tests, callback URL, webhook URLs and merchant account ownership are confirmed.

## Still open

- Configure provider secrets in deployment secret storage and complete sandbox tests for both providers.
- Configure and verify public webhook endpoints and customer return URL.
- Add payment reconciliation, refunds/chargebacks, cancellation/renewal handling and failed/expired checkout cleanup.
- Add plan-entitlement enforcement across team, WhatsApp, social, lead and AI operations. The catalogue is not itself an enforcement layer.
- Review admin audit and sensitive manual subscription changes.
- Run migrations and production-equivalent smoke tests only through the approved final release process.


## Billing read-access audit checkpoint

Commits `0153eb1` and `1b0192e` close a controller-level privilege gap: the authenticated current-billing endpoint previously returned subscription and payment transaction details to any workspace member. It now requires the owner role, matching the documented owner-only billing workflow. Controller regression tests cover owner access and manager/agent denial. The public plan catalogue remains public; checkout remains owner-only; payment webhooks remain signature-verified.

Flutterwave settlement now requires the verified NGN amount to match the invoice without rounding. A regression case checks that a payment one kobo short cannot enter settlement. Provider sandbox acceptance remains pending.

The API CI job applies the billing migrations to a disposable PostgreSQL 16 fixture. The database tests exercise hosted-checkout reservation and signed test webhooks for each plan, concurrent duplicate callbacks, invoice identity, full credit, activation and refusal of a second full charge. Provider calls in this fixture are mocked.
