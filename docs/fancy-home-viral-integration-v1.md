# Fancy HOME Viral Intelligence — isolated integration

## Scope
This branch reuses `ViralFirstDiscoveryV1`, `PasarelaMeasuredViralV1`, and `TikTokTrendEvidenceV1` with a dedicated `fancy_home` profile. It does not fork the discovery engine or change the Pasarela profile, scheduler, page token, publishing switches, or tables.

The pipeline:
1. Reads current Google Trends and corroborating Google News RSS sources for the US/MX.
2. Optionally adds recent TikTok general-trend observations and measured YouTube video growth. TikTok terms are matched against a HOME-only profile. YouTube uses separate Fancy snapshot and run tables, so the Pasarela measurements are not mixed with HOME.
3. Requires at least two independent, recent sources before a candidate can become a Fancy HOME article draft. YouTube views and engagement are reported only when measured; trend presence alone is never labeled social virality.
4. Optionally asks the existing Anthropic model for one original Spanish HOME article, then validates it with Fancy's article schema.
5. Saves only to the existing `fancy-editorial-drafts` review branch when the separate save flag is enabled. Nothing writes to Fancy's public site or sends to Facebook/Instagram.

## Review storage visibility
The review branch is in `salasclara/pasarela-servidor`, which is a public repository. Any saved draft JSON and preview JPG in that branch are therefore publicly accessible. This is a temporary review flow; it is not a private review panel or private database. The save action is disabled by default and also requires the explicit acknowledgement `FANCY_HOME_REVIEW_PUBLIC_CONFIRM=GUARDAR-EN-RAMA-GITHUB-PUBLICA`. Do not save personal, confidential, or unpublished sensitive information there. A private storage destination must be connected before using this flow for confidential drafts.

## Controls and costs
The script is one-shot and is not connected to a cron, Railway worker, or the Pasarela worker.

Read-only discovery (Google Trends/News; YouTube and TikTok only when their credentials and database settings exist):
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes node scripts/fancy-home-viral-discovery-v1.js
```

Generate one article draft with Claude (Anthropic API usage):
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes FANCY_HOME_EDITORIAL_GENERATE=yes node scripts/fancy-home-viral-discovery-v1.js
```

Optionally select and enhance a Pexels image (requires Pexels key and database):
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes FANCY_HOME_EDITORIAL_GENERATE=yes FANCY_HOME_PEXELS_ENABLED=yes node scripts/fancy-home-viral-discovery-v1.js
```

Save that draft and image to the public GitHub review branch only when the public-visibility acknowledgement is also set:
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes FANCY_HOME_EDITORIAL_GENERATE=yes FANCY_HOME_SAVE_REVIEW=yes FANCY_HOME_REVIEW_PUBLIC_CONFIRM=GUARDAR-EN-RAMA-GITHUB-PUBLICA node scripts/fancy-home-viral-discovery-v1.js
```

Required credentials are supplied only as server environment variables: `YOUTUBE_API_KEY`, `TIKTOK_MCP_DATABASE_URL`, `TIKTOK_MCP_BOOTSTRAP`, `ANTHROPIC_API_KEY`, `PEXELS_API_KEY`, and `FANCY_EDITORIAL_GITHUB_TOKEN`. Do not put them in GitHub, logs, or terminal history. The save step refuses to overwrite a review draft.

The YouTube discovery uses the existing threshold of 100,000 views and requires increases in both views and engagement between observations. The Fancy HOME profile has a separate 30-minute observation lock and separate PostgreSQL tables. No new paid provider was added. Claude runs only when explicitly enabled and processes at most one qualified article per run.

## Pexels and reviewed web publication

When `FANCY_HOME_PEXELS_ENABLED=yes` and a Pexels key plus private PostgreSQL connection are configured, the one-shot discovery runner:
- Reuses the existing Pexels search/ranking logic and local photo enhancement.
- Uses a brand-specific photo-use table, so it cannot reserve or alter Pasarela's photo rotation.
- Adds a cropped 1200×630 JPEG, source URL, photographer credit, alt text, and image hash to the Fancy review proposal. Rights remain unapproved until a reviewer marks them reviewed.

A separate one-shot publisher connects that proposal to Fancy's existing GitHub/Vercel publisher:
- `scripts/fancy-home-review-publish-v1.js` reads a JSON proposal from the `fancy-editorial-drafts` branch.
- It requires a reviewer identity, approval timestamp, product check, image-rights check, affiliate disclosure check, and the reviewed visual record.
- Dry-run is the default. A live write requires `FANCY_HOME_WEB_LIVE=yes`, slug-matched confirmation, and the server-side Fancy web token.
- The image is uploaded to Fancy's web repository and verified against its SHA-256 before the article is published. The publisher then checks the public article HTML and updates `editorial-feed.json`.
- Social approval has a separate flag and exact slug confirmation. The script only marks the feed entry eligible; it never sends to Meta. The existing idempotent bridge and its separate send lock remain unchanged.

A companion draft PR in the Fancy web repository renders verified feed images in HOME cards. It is not merged or deployed.

## Remaining integration boundary

Image search and composition now reuse the Pexels and local enhancement modules in the server. A reviewer still has to check image relevance and rights. No automatic worker is connected, so discovery and draft generation remain one-shot. Analytics continue through the existing Fancy modules after a real post; no post or analytics collection was run from this branch.

The radar integration remains in a draft PR against the isolated Pasarela radar branch; it does not change `main` or Pasarela's active schedule.
