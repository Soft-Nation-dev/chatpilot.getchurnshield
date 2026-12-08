# Group 10 — Tests, performance and technical debt

Partial; CI pending. Commit 2b8e564 adds a production dependency npm audit matrix for ChatPilot, WB and frontend. Initially report-only to establish the existing vulnerability baseline; audit failures must be reviewed before release and the gate tightened after remediation. Existing CI tests/builds remain mandatory. Coverage, lint, integration, load and database constraint reviews remain open.

The integrated build at `844177f` passed all seven jobs in [run 47844061717](https://github.com/Soft-Nation-dev/chatpilot.getchurnshield/actions/runs/47844061717). Its API suite passed 208 tests, including invoice settlement on PostgreSQL for all three plans. Production dependency audits were advisory-only: API 38 high / 3 critical, WB 20 high / 2 critical, frontend 17 high / 3 critical. These findings require dependency remediation and revalidation before release.

Updated the three lockfiles and the pinned Baileys dependency. The audit matrix now fails on critical production findings or audit execution errors. High findings remain visible for remediation. CI uses a disposable PostgreSQL fixture for concurrent invitation acceptance as well as monthly billing.

Run [47912740345](https://github.com/Soft-Nation-dev/chatpilot.getchurnshield/actions/runs/47912740345) reported zero critical production dependency findings in each application. API has 21 high and 35 moderate, WB has 5 high, and frontend has 4 moderate. High findings in framework and Prisma dependency chains remain release review items.

On 8 December, the production dependency audits in run `48155829356` reported API 20 high and 35 moderate, gateway 5 high, and frontend 4 moderate. All three passed the critical threshold. The API job revealed a BullMQ type mismatch and missing message fields in the PostgreSQL fixture. Both were corrected for the next run.
