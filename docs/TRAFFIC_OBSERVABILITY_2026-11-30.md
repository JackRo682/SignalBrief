# Public arrival and activity measurement

## Authorized scope and production evidence

The owner requested an explanation for hundreds of Kakao ad clicks versus six
administrator log entries, a more precise tracking implementation, and deployment.
The source baseline is `535acc6438392b07c8af9afb5eec91f6bb2a2a82`.

A read-only production inspection on November 30 found 16 pre-login events across
six opted-in sessions: one session on November 27, one on November 29, and four on
November 30 (KST). The separate successful-disclosure document counter contained
58 requests and began at `2026-11-30T06:34:25.8383Z` (15:34 KST). These are observed
database measurements, not imported ad-platform counts or estimates of people.

The new `/disclosures` routes were admitted by the pre-login journey vocabulary
but omitted from acquisition and screen-time validators. Consequently, visitors
who remained on these routes could be absent from those headline metrics even
after opting in. The database and TypeScript allowlists now agree.

## Resulting behavior

- `/ops` prominently separates server document requests from opted-in browsers,
  sessions, page views, ordered actions and signed-in activity.
- Canonical production HTML GETs to recognized public routes are aggregated
  before rendering through `NextFetchEvent.waitUntil`. Redirects, API/assets,
  RSC, prefetch/prerender, known bots, QA URLs and DNT/GPC requests are excluded.
- The aggregate stores only UTC hour, fixed page/source category, release,
  request count and latest receipt time. It contains no visitor/session/account
  identifier, IP, cookie, full URL, query, raw referrer or user agent. There is no
  anonymous per-person history. Retention is 90 days.
- The writer uses the existing server-only `SB_DISCLOSURE_ARRIVAL_TOKEN` capability;
  no additional account, paid service or environment variable is required.
  Table access remains private and RLS-enabled. Public wrappers use invoker rights;
  narrowly granted private implementations enforce the capability or administrator
  session/MFA checks.
- Reports expose KST daily totals, page/source breakdowns, collection start,
  latest receipt and refresh time, CSV export and the existing 30-second refresh.
  Failed refreshes retain explicitly labeled stale data; denied access clears it.
- Opted-in disclosure views require successfully displayed content. Different
  detail pages create separate events while retaining only fixed labels, never
  receipt identifiers or URL parameters.
- Product actions use the same bounded, in-memory retry queue as acquisition:
  stable event IDs, 48-job admission cap, four-attempt maximum, two-minute expiry,
  keepalive delivery and repeated account/consent/privacy checks.
- Withdrawal sends the captured identity for erasure even if browser storage
  writes fail. Reconsent never revives an identity pending erasure.

## Definitions and limits

An ad click, incoming HTML request, successfully displayed page, opted-in session,
browser identity and signed-in account are different units. Repeat loads count
as repeat requests. Requests do not prove successful rendering or a human visit.
The existing successful-disclosure counter remains separate.

Server counters do not include client-only route changes. Opted-in journey logs
describe those changes. Per-request source uses the current allowed referral
category; consented sessions retain their existing first-touch attribution.

An untagged `/disclosures/kakao` visit is categorized as Kakao; explicit source
tags take precedence. This category identifies the entry route, not independently
verified paid clicks. No Kakao click or cost data is imported by this change.

No missing historical traffic is reconstructed. New request coverage begins when
the database measurement and production code are active. Early partial days and
periods before measurement are identified. The counter intentionally does not
retry an ambiguous network timeout, which could otherwise double an increment.
Known-bot filtering cannot identify all automation. Individual activity remains
subject to consent, delivery and browser limitations.

## Validation and deployment order

1. Apply the additive migration before publishing the new client. Existing clients
   remain compatible with the expanded fixed vocabularies.
2. Publish the matching repository source to the existing SignalBrief Vercel
   project, preserving domains, authentication and public access.
3. Confirm the production release identity and a real request counter increment;
   confirm that an equivalent QA request does not increment it.

Completed targeted checks:

- 98 client regressions across eight files.
- 78 administrator/report regressions across four files.
- 34 document classifier, writer, proxy and private-route regressions.
- 30 actual-migration PGlite tests.
- 77 tests against isolated loopback PostgreSQL 16.2, including 32 concurrent
  increments from four clients, capability/access checks, disclosure-only metrics
  and withdrawal. The temporary database server was stopped afterwards.

Full repository checks and browser/production release evidence are recorded in
the associated pull request and deployment report. A missing local Chromium
binary and a blocked browser download must not be reported as passed browser QA.
The repository's existing scope guard and negative assertions are preserved;
only reviewed, authorized source hashes are refreshed in its manifest.
