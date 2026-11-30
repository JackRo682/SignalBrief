# Visitor tracking reliability and GA4 detail — 2026-11-30

Exact-source CI outcomes and the production release identity are recorded in
[pull request 72](https://github.com/JackRo682/SignalBrief/pull/72). Test counts
below distinguish the initial focused checks from subsequent browser review.

## Request and observed boundary

The owner requested more detailed and responsive visitor activity records, an
investigation of the difference between advertising clicks and recorded visitors,
and an inspection of the existing GA4 property.

Read-only checks of the production dashboard, database and GA4 confirmed that the
administrator total describes consenting browser identities, not every ad click
or a count of people. Collection dates and metric definitions differ across the
reports. The stored rows agreed with the dashboard; there was no evidence of a
five-row display limit or a current database-ingestion outage. Historical activity
that was never collected cannot be recovered. The investigation did not establish
how many missing visits were attributable to refusal, blocking, early departure,
repeat clicks or transport failure.

GA4 previously received allowlisted public pageviews, signup clicks and verified
new signups. Enhanced Measurement was off. It did not already contain a complete
record of internal navigation, scroll depth or private product activity.

## Changes

- Consented acquisition, journey and screen-exposure events use a shared,
  memory-only retry transport. Event IDs remain stable across retries. It admits
  at most 48 pending events, retains each for at most two minutes and makes at most
  four attempts. The same bounds include events waiting behind the existing
  ordered acquisition queue. Reconnect, visibility and lifecycle events can flush
  eligible work; HTTP 429 cooldowns still apply.
- A 10-second browser request timeout accommodates the collector's eight-second
  upstream timeout. Signup navigation waits at most 2.5 seconds for analytics;
  the keepalive request may finish later. Withdrawal and account transitions
  invalidate pending work, including an in-memory refusal when storage fails.
- Initial journey events retain their first sequence and event ID through a
  retry. Discarding an unacknowledged first entry clears that session, allowing
  the next observed action to begin a complete session.
- A visible screen can register a zero-time exposure even when the browser does
  not report focus. Focused active time receives a five-second checkpoint and
  subsequent 15-second checkpoints. Hidden, blurred and idle time remain excluded.
- Recognized Kakao and Daum referrer domains map to the existing `kakao` category.
  Explicit source parameters retain priority; lookalike domains do not match.
- The administrator summary refreshes every 30 seconds while visible, with a
  toggle, overlap prevention, cancellation and access-denial handling. The session
  explorer and comparison report retain their current state. A coverage panel
  distinguishes ad clicks, browsers and sessions, displays actual first-observed
  timestamps and links to the configured GA4 property.

## Additional GA4 measurements

Expanded Google measurements require a fresh grant for the dated optional
disclosure. An older Google grant continues to cover the original page/signup
scope only. Existing refusals remain settled.

| Event | Meaning | Fixed report fields |
|---|---|---|
| `public_navigation` | Link between allowlisted public screens | `source_screen`, `destination_screen`, `link_area`, `link_kind`, `first_touch_source` |
| `public_cta_click` | Public action or in-page section link | Same fields |
| `signup_click` | Existing signup click, enriched without a duplicate CTA event | Same fields after renewed consent |
| `scroll_depth` | Downward visible scrolling reaches 25, 50, 75 or 90 percent of scrollable distance | `source_screen`, `first_touch_source`, `percent_scrolled` |

Each scroll threshold is sent once per public pageview. Mounting, resizing and
hidden scrolling do not create milestones. Only fixed route names and categories
cross the Google boundary; link text, arbitrary URLs, queries, fragments, account
identifiers and private product content are excluded. QA tabs, Do Not Track and
Global Privacy Control block collection. Enhanced Measurement remains off to
retain explicit event scope and avoid duplicate manual pageviews.

The five event-scoped custom dimensions corresponding to source screen,
destination screen, link area, link kind and first-touch source were saved and
verified in the existing GA4 property. These definitions apply to newly collected
events; they do not backfill missing historical interaction data.

## Verification and release gates

- Focused transport, consent, journey, exposure and product-ordering tests:
  62 passed. Independent review found and corrected shared admission-bound and
  rate-limit cooldown edge cases.
- Public analytics, interaction and consent-renewal tests: 28 passed, including
  withdrawal/regrant in another tab while the Google tag loads.
- Dashboard, unified operations and navigation tests: 67 passed.
- Kakao/Daum source-referrer tests: 8 passed.
- The full repository verifier is a separate release gate; its result must be
  recorded before publication. Exact-commit CI supplies the real PostgreSQL and
  desktop/mobile browser gates.
- Local Playwright could not launch: the installed Chromium launcher has no
  browser executable, and the browser download endpoint is blocked in this
  environment. This is an infrastructure block, not a passing browser run.

The first broad desktop/mobile run passed 163 cases and exposed two mobile signup
failures: the expanded fixed consent notice intercepted the submit button. The
follow-up makes the first-level notice compact, retains the full disclosure in an
expandable section, and keeps the consent controls accessible. A dedicated browser
regression exercises signup with the notice unanswered; the early acquisition
workflow also includes both previously failing signup flows and the new public
interaction test. No forced clicks, auto-consent or assertion weakening is used.

The scope manifest records only the intentionally reviewed source changes.
The scope-checking script, database schema, RLS and server ingestion contracts are
unchanged. Production acceptance must verify the deployed source identity,
coverage/refresh UI and GA4 links separately from tests.

## Operational limits

Delivery is best effort: pending memory-only work cannot survive a closed
document. Retry does not override refusal, privacy controls, rate limits or
account authorization. The dashboard remains an observed, consented population;
it cannot be expected to equal advertising clicks. Compare matching date ranges
and campaign sources. Private product behavior remains in the separately
consented internal report and is not exported to GA4.
