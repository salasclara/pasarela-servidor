# Pasarela V1 — acceptance checklist

This branch is an isolated prototype. Do not deploy it or merge it as a production feature yet.

## Reproduce the preview
- Node 22: node --test test/pasarela-*-v1.test.js
- node scripts/pasarela-real-news-preview-v1.js
- The sample is dated and fixed; verify its source before using it editorially.
- No calls to Facebook, AI services, database, or production scheduler.

## Pilot gates
1. Verify live RSS inputs, dates, source links and factual accuracy.
2. Verify image licensing or use original artwork; RSS availability is not permission.
3. Convert story artwork to supported image format and inspect actual output.
4. Verify current Meta Graph API version and permissions with read-only checks before any publishing test.
5. Persist daily slot idempotency and approval state; use America/Chicago timezone with DST.
6. Add a disabled-by-default production switch and ensure existing Pasarela and Fancy schedules are unaffected.
7. Approve one controlled publication, then observe results before enabling recurring publication.
8. Track organic qualified views, actual earnings, production cost and time by format at 7, 14 and 30 days.

Social and search observations require a separately verified authorized provider. Editorial scores are not viral metrics. No new paid services are assumed.
