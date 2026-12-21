# Detail-screen UI regression checks

## Scope

Contact details, lead/Buyer Finder details, and social settings. The test uses synthetic
customers and intercepts every API request. Unknown external requests are blocked. It
must only run against localhost; it never sends real messages or disconnects real accounts.

## Run

1. Install the frontend's normal dependencies and start `npm run dev` in `frontend`.
2. Provide Playwright in the test environment. If it is not on Node's module search path,
   set `PLAYWRIGHT_MODULE` to the absolute path of an existing Playwright installation.
3. Optionally set `UI_TEST_BROWSER` to an existing Chrome/Chromium executable. Otherwise
   Playwright uses its installed Chromium. `UI_TEST_URL` defaults to `http://127.0.0.1:3002`.
4. From `frontend`, run `node tests/ui-detail-smoke.cjs`.

Screenshots are saved under the ignored `output/ui-detail-qa` directory at the repository
root, not committed with customer data. All screenshots use fixtures.

## Coverage

- Layout overflow at 360, 390, 430, 768, 1024, and 1440 pixels.
- Long names and unbroken message text.
- New-message cue and preserved reading position while refreshing.
- Draft retention after failed sends and clear success feedback.
- Existing conversation retained when a background refresh fails.
- AI action confirmation and server-refreshed preference display.
- Expired social connection state and disconnect confirmation/cancellation.
- Owner-only social actions and programmatically labelled manual fields.
- Browser runtime exceptions.

## Still required before full roadmap sign-off

As of 21 December 2026, the production build and TypeScript validation passed. The
local browser suite has not completed (development-server startup/compilation timed
out). The user will perform visual verification and authorized deployment on passing
code/build checks. The checks below are coverage goals, not a record of passed tests.

Physical Android/iOS keyboard and safe-area tests; authenticated production read-only
visual checks; slow/offline transitions; screen-reader testing; and tests of remaining
admin, authentication, and public screens. Fixture checks do not prove delivery through
WhatsApp/Meta or real account permissions.
