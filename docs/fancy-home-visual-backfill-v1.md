# Fancy HOME visual backfill (manual, one article)

This runner prepares one already-reviewed HOME article's missing image for private editorial review. It reuses Fancy's visual generator, PostgreSQL budget ledger, and private review branch.

## Scope and safeguards

- The only eligible slug is `organizar-cajones-cocina-sin-comprar`.
- Revalidates the canonical Fancy feed: published HOME article, reviewer and approval timestamp, canonical URL, and no visual.
- Checks the dedicated private review branch has no existing draft or image paths before reserving spend.
- Reserves against Fancy's own monthly ledger before any paid model request.
- Uses the existing image generator and HOME visual evaluator. A rejected or uncertain result is not staged for review.
- A passing image is saved only to the private `fancy-editorial-drafts` branch. It remains an unapproved draft with `distributionApproved: false`.
- Does not update the public site/feed, publish the article, schedule social content, or call Facebook/Instagram.
- The generator records a one-attempt-per-slug row. If a request fails or its cost is uncertain, stop and inspect the ledger; never delete the row or rerun the slug.

## Budget

The hard monthly cap is USD 20. The package reserves USD 3 before generation; this is a safety reserve, not the final cost. Before running, reconcile any Fancy HOME spend earlier in December that is not already in the Fancy ledger. Pass that unledgered amount in cents as `-OpeningCents`. Do not assume zero. The ledger blocks duplicate reservations, uncertain spend, and a reservation that would cross the cap.

The PowerShell wrapper sets the flags below only for this one command. It does not change Railway variables or trigger a deploy/scheduler:

```text
FANCY_HOME_VISUAL_BACKFILL_ENABLED=yes
FANCY_HOME_AI_VISUAL_ENABLED=yes
FANCY_HOME_SAVE_REVIEW=yes
FANCY_HOME_PRODUCTION_BUDGET_ENABLED=yes
FANCY_HOME_BUDGET_MONTH=2026-12
FANCY_HOME_MONTHLY_BUDGET_CENTS=2000
FANCY_HOME_PACKAGE_RESERVE_CENTS=300
FANCY_HOME_MONTH_OPENING_CENTS=<reconciled unledgered Fancy HOME spend, in cents>
FANCY_HOME_VISUAL_SLUG=organizar-cajones-cocina-sin-comprar
```

The Railway production service must already contain Fancy's existing `TIKTOK_MCP_DATABASE_URL`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and `FANCY_EDITORIAL_GITHUB_TOKEN`. The Railway CLI must be authenticated as an authorized operator. Do not print or paste secret values. The review token needs only the repository access required to write the private review branch.

## Windows PowerShell: isolated checkout and one-shot run

Use a new folder so existing local edits are untouched:

```powershell
git clone --branch fancy-home-visual-backfill-v1 https://github.com/salasclara/pasarela-servidor.git "$HOME\PasarelaServidor-fancy-visual-backfill"
Set-Location "$HOME\PasarelaServidor-fancy-visual-backfill"
npm ci
```

After reconciling the opening amount, run the wrapper with the exact cents. This pulls the existing Railway production service variables into a local one-shot process; it does not deploy code or change the service configuration:

```powershell
railway run --project 4b1788ef-2d35-4a5e-9c66-62f51abfbedd --environment df88c3b5-3367-449c-afd4-eccd404c0e9b --service 99663857-b75e-4cc9-b9aa-1932805e763b powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\fancy-home-visual-backfill-v1.ps1 -OpeningCents <CENTAVOS_RECONCILIADOS>
```

Replace `<CENTAVOS_RECONCILIADOS>` with a number such as `0` only if reconciliation confirms no unledgered December Fancy HOME spend. Never include credential values in the command.

Expected success: `STAGED_FOR_PRIVATE_REVIEW`, a private review path, visual and match scores, `published: false`, and `socialSent: false`. On any error or uncertain result, stop; inspect the Fancy budget and visual-attempt records before doing anything else.
