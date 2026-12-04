# Fancy HOME visual backfill (manual, one article)

This runner is a guarded way to prepare one reviewed article's missing image for private editorial review. It uses Fancy's existing visual generator, PostgreSQL budget ledger, and private review branch.

## Scope and safeguards

- Queue currently contains only `organizar-cajones-cocina-sin-comprar`.
- Requires the canonical Fancy feed to show the article as published HOME content with reviewer and approval timestamp, and no existing visual.
- Checks the dedicated private review branch has no existing draft or image paths before reserving spend.
- Reserves against Fancy's own monthly ledger before any paid model request.
- Uses the existing image generator and HOME visual evaluator. A rejected or uncertain result is not staged for review.
- A passing image is saved only to the private `fancy-editorial-drafts` branch. It remains an unapproved draft with `distributionApproved: false`.
- It does not update the public site/feed, publish the article, schedule social content, or call Facebook/Instagram.
- The image generator records a one-attempt-per-slug row. A failure or uncertain request must be investigated; do not delete that row or rerun the slug.

## Budget configuration

Set these Fancy-only environment variables in the runtime that already has the Fancy PostgreSQL connection:

```text
FANCY_HOME_VISUAL_BACKFILL_ENABLED=yes
FANCY_HOME_AI_VISUAL_ENABLED=yes
FANCY_HOME_SAVE_REVIEW=yes
FANCY_HOME_PRODUCTION_BUDGET_ENABLED=yes
FANCY_HOME_BUDGET_MONTH=2026-12
FANCY_HOME_MONTHLY_BUDGET_CENTS=2000
FANCY_HOME_PACKAGE_RESERVE_CENTS=300
FANCY_HOME_MONTH_OPENING_CENTS=<confirmed Fancy HOME spend earlier in this month, in cents>
FANCY_HOME_VISUAL_SLUG=organizar-cajones-cocina-sin-comprar
```

Also provide the runtime's existing `TIKTOK_MCP_DATABASE_URL`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and `FANCY_EDITORIAL_GITHUB_TOKEN`. Never put secret values in a command transcript or commit. The review token needs only the repository access required to write the private review branch.

The USD 20 cap is a hard maximum. The USD 3 reservation is per package and is not an estimate of final cost. Before running, reconcile actual prior Fancy spend for this month and set `FANCY_HOME_MONTH_OPENING_CENTS` accordingly. Do not assume it is zero. The runner refuses a wrong month, missing configuration, duplicate reservation, uncertain cost, or a reserve that would exceed the cap.

## Run

From the repository root in the configured, approved runtime:

```sh
node scripts/fancy-home-visual-backfill-v1.js
```

Expected successful result: `STAGED_FOR_PRIVATE_REVIEW`, a path in the private review branch, visual and match scores, and `published: false` / `socialSent: false`. If it fails or returns an uncertain status, stop and inspect the Fancy-specific budget and visual-attempt rows before taking further action.
