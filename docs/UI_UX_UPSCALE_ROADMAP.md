# GetChurnShield UI/UX Upscale Roadmap

## Objective

Upgrade the complete GetChurnShield experience—customer dashboard, admin dashboard,
authentication, onboarding, marketing, and legal screens—while retaining the existing
emerald/teal colour identity. The result should feel deliberate, trustworthy, fast, and
easy to operate on mobile before it is considered complete on desktop.

This programme improves presentation and interaction without changing business logic,
permissions, review-sensitive integrations, or production data behaviour unless a
separate functional change is approved.

## Progress tracker

Last updated: 21 December 2026

“Implemented” below means the first responsive UI migration, not completion of every
enhancement listed in the phase specification. Real-device checks and unimplemented
workflow enhancements remain open until separately verified.

| Workstream | Status | Notes |
| --- | --- | --- |
| Route and component inventory | Complete | 27 product, admin, auth, marketing, and legal screens catalogued |
| Responsive visual baseline | In progress | Route checklist exists; authenticated screenshots and real-device captures remain |
| Design tokens and shared primitives | In progress | Semantic tokens, responsive page structure, state panels, buttons, and cards implemented; component gallery remains |
| Authenticated application shell | Implemented; visual QA pending | Grouped navigation, company logo, mobile bottom navigation, safe-area layout, notification sheet, and accessible touch targets implemented |
| Dashboard | Implemented; visual QA pending | Clear action hierarchy, API retry state, mobile CTA, accessible AI control, and standard empty state |
| Chats | Implemented; visual QA pending | Mobile inbox/conversation split, preserved reading position, new-message cue, touch-safe controls, and responsive operations panel |
| Contacts | Implemented; visual QA pending | Responsive contact cards, accessible navigation and AI controls, standard filtering and empty states |
| Leads and Buyer Finder list | Implemented; visual QA pending | Dedicated mobile opportunity cards replace the compressed table; desktop table retained |
| Content Automation | Implemented; visual QA pending | Responsive schedule, clearer safety controls, accessible platform/day selectors, and in-flow mobile actions |
| Content Approval | Implemented; visual QA pending | Mobile-first post controls, consistent previews, full-width approval actions, and standard empty state |
| Property Vault | Implemented; visual QA pending | Responsive listing cards, safer media actions, autosaved form retained, and in-flow mobile save action |
| Media Library | Implemented; visual QA pending | Responsive upload flow, mobile-safe asset actions, extraction visibility, and standard loading/empty states |
| Setup and Settings | Implemented; visual QA pending | Consistent page hierarchy, clearer setup progress, mobile controls, and simplified settings layout |
| Team and Billing | Implemented; visual QA pending | Mobile-safe member administration, permission state, exact expiry visibility, plan selection, checkout, and transaction states |
| Contact and lead details | Build passed; user visual verification pending | Shared mobile conversation panel, stable reading position, 15-second visible-tab refresh, draft-preserving error feedback, customer context, automation history, and explicit AI action confirmations |
| Social settings | Build passed; user visual verification pending | Connection health and expiry, owner-only controls, inline disconnect confirmation, expandable guide/diagnostics, and labelled advanced fields |
| Admin, auth, marketing, and legal | Not started | Follow the phase order below |

### Validation log

- 11 December 2026: shared shell and design-system foundation completed a clean Next.js production build covering all 31 generated routes.
- 11 December 2026: Dashboard, Chats, Contacts, and Leads/Buyer Finder completed TypeScript validation after their first responsive migration.
- 11 December 2026: Content Automation, Content Approval, Property Vault, and Media Library completed their first responsive migration and TypeScript validation.
- 11 December 2026: Setup, Settings, Team, and Billing completed their first responsive migration. Header clutter and narrow-screen Dashboard overflow were corrected; mobile action bars no longer cover form content.
- 15 December 2026: Contact, lead/Buyer Finder detail, and social settings migrated to shared responsive layouts. Existing API endpoints, permissions, and outbound safety gates are unchanged. Local fixture-based UI regression coverage added in `frontend/tests/ui-detail-smoke.cjs`; see `docs/UI_DETAIL_QA.md` for safe execution.
- 16 December 2026: Production Webpack build and its TypeScript validation passed, generating all 31 routes. Framework warnings remain for the middleware convention and an internal Edge-runtime import. Local browser assertions were not completed because development-server startup/compilation timed out.
- 21 December 2026: User elected to perform visual verification personally and authorized deployment on passing code/build checks. No claim of completed six-width or real-device visual QA is made for this increment.

## Definition of done

Every screen must:

- work without horizontal page scrolling at 360, 390, 430, 768, 1024, and 1440 pixels;
- keep the primary action and current status clear within the first viewport;
- have useful loading, empty, success, partial-success, error, and permission-denied states;
- use consistent page titles, spacing, cards, controls, filters, dialogs, and feedback;
- support keyboard navigation, visible focus, semantic labels, and adequate contrast;
- preserve user input during refreshes, validation errors, and recoverable failures;
- use touch targets of at least 44 by 44 pixels on mobile;
- explain technical statuses in customer language, with detailed diagnostics available on demand;
- avoid layout jumps, clipped dialogs, overlapping notifications, and inaccessible off-screen actions;
- pass visual regression and real-device workflow tests before release.

## Product-wide experience direction

### Visual language

- Retain emerald and teal as the brand colours, but use them mainly for primary actions,
  active states, positive status, and carefully controlled highlights.
- Use neutral surfaces and stronger typography hierarchy to make operational data easier
  to scan. Reduce decorative gradients behind dense working screens.
- Standardise elevation, borders, corner radii, icon weight, spacing, and status colours.
- Use the company logo consistently instead of placeholder chat or shield marks.
- Establish explicit tokens for colour, type, spacing, radius, shadow, motion, and z-index.

### Interaction language

- One obvious primary action per section; secondary actions remain available but quieter.
- Replace unexplained toggles with a title, short consequence, current state, and confirmation
  where the action is risky.
- Use progressive disclosure: show the decision-making information first and place logs,
  retries, and technical details inside expandable panels.
- Give every background process a visible state: queued, running, succeeded, partly succeeded,
  needs attention, or failed, including last run and recommended next action.
- Use optimistic updates only where recovery is safe; otherwise show a clear in-progress state.

## Phase 0 — Baseline and safeguards

1. Capture screenshots of every route at 390, 768, and 1440 pixels.
2. Record the key workflow for each screen and its existing API dependencies.
3. Create a UI issue register covering overflow, hierarchy, touch targets, content density,
   loading behaviour, empty states, error handling, and accessibility.
4. Add lightweight visual regression coverage for the shared shell and highest-risk screens.
5. Define a feature-flag or incremental release strategy so visual changes can ship without
   interrupting Meta review flows or active customer operations.

Deliverable: a signed-off baseline and route checklist. No visual redesign ships in this phase.

## Phase 1 — Design system foundation

Build reusable primitives before redesigning individual pages:

- `AppShell`, `PageHeader`, `PageSection`, `StatCard`, and `ActionCard`;
- responsive `DataTable` with mobile card/list mode;
- `FilterBar`, search, tabs, segmented controls, and filter drawers;
- `StatusBadge`, health indicator, progress stepper, and timeline;
- buttons, inputs, selects, text areas, upload zones, date controls, and password fields;
- sheet, modal, confirmation dialog, dropdown, toast, notification centre, and tooltip;
- skeleton, empty state, inline error, full error state, and retry state;
- media thumbnail, property card, social post preview, chat bubble, and activity item;
- standard destructive-action treatment and permission-aware disabled states.

Refactor the current global CSS into semantic tokens while preserving the brand palette.
Create a small internal component gallery so future screens cannot drift visually.

Deliverable: reusable components with responsive and accessibility tests.

## Phase 2 — Mobile-first application shell

Redesign the elements shared by every authenticated screen:

- Desktop: collapsible, grouped sidebar with clear sections and persistent active state.
- Mobile: compact top bar plus a task-focused bottom navigation for the most frequent areas;
  the full navigation remains in a labelled menu sheet.
- Replace the long ungrouped navigation list with logical groups such as Overview,
  Conversations, Growth, Content, Assets, and Workspace.
- Make the notification centre a full-height mobile sheet and a properly layered desktop panel.
- Provide a user/workspace menu for profile, subscription, settings, and sign out.
- Add breadcrumbs only on deeper detail screens.
- Use safe-area padding and a consistent mobile page gutter. Keep form actions in normal
  page flow; the user explicitly rejected floating bars that obscure content.
- Respect reduced-motion preferences and remove unnecessary page-wide entrance animations.

Deliverable: all authenticated routes inherit the new shell without changing their inner content.

## Phase 3 — Core daily workflows

These screens receive the first full redesign because customers use them to understand and
operate the product.

### Dashboard `/dashboard`

- Lead with system health, current priorities, and actions that need attention.
- Convert raw statistics into a compact performance summary with meaningful comparisons.
- Show recent automation, qualified leads, pending approvals, and connection problems as a
  unified activity feed.
- Let users dismiss or resolve action items without leaving the page where practical.
- Stack summary cards intelligently on mobile; avoid miniature desktop charts.

### Chats `/chats`

- Desktop: stable conversation list, active conversation, and contextual lead panel.
- Mobile: separate inbox and conversation views with a clear back action and preserved scroll.
- Freeze unnecessary reloading while the user reads or composes; show a subtle new-message cue.
- Make AI mode, soft review, hard takeover, retry status, delivery status, and human responses
  understandable without exposing internal implementation language.
- Keep the message composer accessible above the mobile keyboard and safe area.
- Group diagnostics into an expandable activity panel instead of mixing them into the chat.

### Contacts and contact details `/contacts`, `/contacts/[id]`

- Responsive search/filter controls and a mobile contact-card layout.
- Clear identity, source, current intent, last contact, owner, and next step.
- Consolidate history, notes, properties discussed, and conversation links on the detail screen.

### Leads and lead details `/leads`, `/leads/[id]`

- Make lifecycle stage, qualification evidence, source, assignment, and next action scannable.
- Replace wide tables with cards on mobile and a controlled column set on desktop.
- Present successful and unsuccessful automation attempts in a compact timeline.
- Make manual stage changes and takeover controls explicit and reversible where possible.

Deliverable: the daily sales workflow is complete and tested end to end on real phones.

## Phase 4 — Growth and content workflows

### Buyer Finder `/buyer-finder`, `/buyer-finder/[id]`

- Separate monitoring configuration, scan health, opportunities, and outreach readiness.
- Explain discovery and shadow-review states in plain language.
- Make scan progress, source coverage, last successful scan, failures, and retry actions visible.
- Use a mobile opportunity card with evidence, intent score, source, property context, and actions.
- Keep outreach unavailable or clearly labelled while shadow review is enforced.

### Content Automation `/automation`

- Present the daily content plan as a schedule rather than a collection of settings.
- Clarify content categories, media selection rules, approval behaviour, and next generation time.
- Make enable/disable controls stateful and explain why a run was skipped.

### Content Approval `/content`

- Use recognisable Facebook and Instagram previews with platform labels.
- Prioritise media, caption, approval state, scheduled time, and edit history.
- Make approve, edit, reject, regenerate, publish, and delete actions consistent.
- On mobile, use full-width draft cards with in-flow approval controls that never obscure content.
- Keep comments and replies visually attached to the relevant post.

Deliverable: users can understand, review, and control automated growth work without training.

## Phase 5 — Property and media workflows

### Property Vault `/properties`

- Provide gallery and compact-list views with consistent property imagery.
- Surface extraction/indexing state, duplicates, missing information, and media completeness.
- Redesign property creation/editing as a resilient step-based form with autosaved drafts.
- Support photos, videos, documents, progress, cancellation, and retry without page reloads.
- Keep descriptions and uploads intact when validation or network calls fail.

### Media Library `/media`

- Responsive asset grid with meaningful thumbnails and type indicators.
- Filters for images, videos, documents, property, business, used, and unused media.
- Show indexing status, related property, last use, quality warnings, and safe deletion impact.
- Use a mobile detail sheet rather than squeezing metadata below thumbnails.

Deliverable: assets and properties can be created, corrected, and reused reliably from mobile.

## Phase 6 — Setup, settings, people, and billing

### Setup `/setup`

- Replace the long form with a resumable checklist/stepper.
- Clearly separate business profile, AI behaviour, WhatsApp, social accounts, property data,
  and readiness testing.
- Show prerequisites and connection tests before users reach failure states.

### Settings `/settings` and social settings `/settings/social`

- Break the 1,000-line settings experience into focused sections with local save states.
- Distinguish company profile, AI behaviour, conversation control, notifications, integrations,
  and security.
- Move advanced manual Meta connection behind an explicitly labelled advanced section.
- Provide connection health, last sync, permissions, reconnect, and disconnect behaviour.

### Team `/team`

- Improve role explanations, pending invitations, seat status, and mobile member cards.
- Confirm role changes and removals with impact-aware dialogs.

### Billing `/billing`

- Make trial/paid status, exact expiry, remaining days, plan, and payment history unambiguous.
- Explain calendar-aware subscription dates rather than treating every month as 30 days.
- Provide clear payment success, pending, failure, retry, and receipt states.

Deliverable: workspace administration is understandable without developer assistance.

## Phase 7 — Admin control centre `/admin`

The admin page should be split from its current monolithic implementation into focused modules:

- overview and platform health;
- companies and subscription control;
- user/session access;
- integrations and connection health;
- queues, retries, and failed work;
- audit history and high-risk actions.

For mobile:

- use a compact company list and full-screen detail sheets;
- keep critical actions in labelled menus, never unlabeled icon clusters;
- require confirmation and reason capture for suspension, session revocation, expiry changes,
  impersonation, and destructive operations;
- show whether each command was accepted, completed, rejected, or rolled back by the backend.

Deliverable: every visible admin control has a verified backend effect and audit trail.

## Phase 8 — Authentication, marketing, and legal

### Authentication

Routes: `/login`, `/signup`, `/verify-otp`, `/forgot-password`, `/reset-password`,
and `/accept-invite`.

- Use one consistent branded auth shell and responsive form width.
- Improve field guidance, password feedback, OTP entry, resend timing, and recoverable errors.
- Preserve entered values where safe and clearly communicate the next step.

### Marketing

Routes: `/`, `/features`, and `/how-it-works`.

- Align public messaging and screenshots with the redesigned product.
- Optimise navigation, hero hierarchy, proof, feature explanation, demo media, pricing/CTA flow,
  and mobile performance.
- Ensure the product name and logo are consistent across marketing and application surfaces.

### Legal

Routes: `/privacy`, `/terms`, and `/data-deletion`.

- Improve reading width, table of contents, headings, anchors, mobile typography, and contact actions.
- Keep legal wording unchanged unless separately reviewed.

Deliverable: the experience feels like one product before and after sign-in.

## Phase 9 — Quality, performance, and release

For each phase:

1. Test at the six target widths and on at least one real Android phone and one iPhone-sized viewport.
2. Test slow network, offline interruption, API error, expired session, empty data, and large data sets.
3. Run keyboard and screen-reader checks on navigation, forms, dialogs, tables, and notifications.
4. Measure Core Web Vitals, bundle size, image sizing, unnecessary polling, and render churn.
5. Verify that active Meta review flows and backend permissions remain unchanged.
6. Release incrementally, collect customer feedback, and correct regressions before the next phase.

## Recommended delivery order

| Sprint | Scope | Outcome |
| --- | --- | --- |
| 1 | Baseline, tokens, component gallery | A stable visual and responsive foundation |
| 2 | App shell, navigation, notifications | Every authenticated screen becomes mobile-navigable |
| 3 | Dashboard and Chats | Highest-frequency workflows become clear and usable |
| 4 | Contacts and Leads | Sales context and actions work well on every device |
| 5 | Buyer Finder, Automation, Content | Growth workflows become understandable and controllable |
| 6 | Property Vault and Media Library | Reliable mobile upload, indexing, and asset management |
| 7 | Setup, Settings, Team, Billing | Self-service workspace administration |
| 8 | Admin control centre | Real operational control with safe mobile actions |
| 9 | Auth, marketing, legal, final QA | One polished end-to-end product experience |

## Implementation rule

Do not redesign all pages independently. Complete the shared primitives and shell first, then
migrate one workflow at a time. A screen is not finished because it looks better: it is finished
only when the common states, mobile behaviour, accessibility, API feedback, and regression tests
meet the definition of done above.
