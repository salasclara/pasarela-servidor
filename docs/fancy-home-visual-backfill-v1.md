# Fancy HOME visual backfill (manual, one article)

This one-shot runner prepares the missing image for the already-reviewed HOME article `organizar-cajones-cocina-sin-comprar`.

## Safeguards

- Revalidates the production editorial feed, article approval metadata, canonical URL and absence of an image.
- Reserves against Fancy's separate PostgreSQL budget ledger before paid model calls.
- USD 20 is the monthly hard cap; USD 3 is the reserve for this one package, not a final cost estimate.
- A passing image is saved only to Fancy's private `fancy-editorial-drafts` branch with `distributionApproved: false`.
- Does not change the public website/feed, Facebook, Instagram, scheduler, or persistent Railway variables.
- The runner allows one attempt per article slug. Stop after any timeout, error, rejection or uncertain cost; do not delete attempt/budget rows or retry.
- The temporary JS runner exists only under `/tmp` in the Railway container and is removed when the command exits.

## Required credentials

The running `pasarela-servidor` service already exposes its database connection and model keys internally. The runner uses its existing `TIKTOK_MCP_DATABASE_URL`, or falls back to `DATABASE_URL` from inside Railway's private network. It asks interactively for a GitHub fine-grained token if no review token is already present. Create that token with access to only `salasclara/fancy-by-roxette-web` and **Contents: Read and write**. Enter it only at the hidden prompt; never paste it in ChatGPT, a command, or a log.

## Windows PowerShell

The local folder must be the isolated clone, not the working Pasarela folder:

```powershell
Set-Location "$HOME\PasarelaServidor-fancy-visual-backfill"
git pull --ff-only origin fancy-home-visual-backfill-v1
npm ci
```

Reconcile any unledgered Fancy HOME spend in December and enter that amount as cents in `-OpeningCents`. Use zero only if you have confirmed there was no such spend.

Run the wrapper. It sends the script to the current Railway container over SSH, connects to PostgreSQL from inside Railway, prompts for the GitHub token without echoing it, then removes the temporary runner. It does not deploy or restart the service:

```powershell
.\scripts\fancy-home-visual-backfill-v1.ps1 -OpeningCents <CENTAVOS_RECONCILIADOS>
```

Railway CLI must already be authenticated and have SSH access. The wrapper targets project `powerful-stillness`, environment `production`, service `pasarela-servidor`. Do not use `railway run` for this task: the database hostname is private and does not resolve from the local computer.

Expected success is `STAGED_FOR_PRIVATE_REVIEW`, with a private review path and visual/match scores; output must show `published: false` and `socialSent: false`. If SSH fails or the result is uncertain, stop. No generation has been attempted by this preparation.
