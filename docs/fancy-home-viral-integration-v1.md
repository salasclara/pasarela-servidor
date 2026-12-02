# Fancy HOME Viral Intelligence — isolated integration

## Scope
This branch reuses `ViralFirstDiscoveryV1`, `PasarelaMeasuredViralV1`, and `TikTokTrendEvidenceV1` with a dedicated `fancy_home` profile. It does not fork the discovery engine or change the Pasarela profile, scheduler, page token, publishing switches, or tables.

The pipeline:
1. Reads current Google Trends and corroborating Google News RSS sources for the US/MX.
2. Optionally adds recent TikTok general-trend observations and measured YouTube video growth. TikTok terms are matched against a HOME-only profile. YouTube uses separate Fancy snapshot and run tables, so the Pasarela measurements are not mixed with HOME.
3. Requires at least two independent, recent sources before a candidate can become a Fancy HOME article draft. YouTube views and engagement are reported only when measured; trend presence alone is never labeled social virality.
4. Optionally asks the existing Anthropic model for one original Spanish HOME article, then validates it with Fancy's article schema.
5. Saves only to the existing `fancy-editorial-drafts` review branch when the separate save flag is enabled. Nothing writes to Fancy's public site or sends to Facebook/Instagram.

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

Save that draft to GitHub for editorial review only:
```sh
FANCY_HOME_VIRAL_DISCOVERY_ENABLED=yes FANCY_HOME_EDITORIAL_GENERATE=yes FANCY_HOME_SAVE_REVIEW=yes node scripts/fancy-home-viral-discovery-v1.js
```

Required credentials are supplied only as server environment variables: `YOUTUBE_API_KEY`, `TIKTOK_MCP_DATABASE_URL`, `TIKTOK_MCP_BOOTSTRAP`, `ANTHROPIC_API_KEY`, and `FANCY_EDITORIAL_GITHUB_TOKEN`. Do not put them in GitHub, logs, or terminal history. The save step refuses to overwrite a review draft.

The YouTube discovery uses the existing threshold of 100,000 views and requires increases in both views and engagement between observations. The Fancy HOME profile has a separate 30-minute observation lock and separate PostgreSQL tables. No new paid provider was added. Claude runs only when explicitly enabled and processes at most one qualified article per run.

## Reviewed web publication continuation

A separate one-shot publisher now connects a reviewed HOME proposal to Fancy's existing GitHub/Vercel publisher:
- `scripts/fancy-home-review-publish-v1.js` reads a JSON proposal from the `fancy-editorial-drafts` branch.
- It requires a reviewer identity, approval timestamp, product check, image-rights check, affiliate disclosure check, and a valid visual record before it can publish.
- Dry-run is the default. A live page write requires `FANCY_HOME_WEB_LIVE=yes`, a slug-matched confirmation, and the server-side Fancy web token.
- The page includes the reviewed image, alternative text, credit, canonical metadata, and Open Graph image. The publisher waits for the exact HTML revision to appear publicly before adding it to `editorial-feed.json`.
- Social approval has its own flag and exact slug confirmation. The script only marks the feed entry eligible; it never sends to Meta. The existing idempotent bridge and its independent send lock remain separate.

The Fancy web repository has a companion draft PR that renders verified feed images in HOME article cards. It is not merged or deployed.

## Remaining integration boundary

The review record must currently contain a `visual` object with `url`, `sourceUrl`, `alt`, `credit`, and `rightsReviewed: true`. The web layer validates the allowed Fancy/Pexels hosts and checks that the image is reachable. Automatic image selection through the Fancy Visual Engine is not wired because that engine's source/API is not present in the two repositories reviewed. No image-selection code was duplicated.

No change connects discovery to a scheduled worker. No deployment, public article write, Meta post, or analytics collection was run from this branch. The radar integration remains in a draft PR against the isolated Pasarela radar branch; it does not change `main` or Pasarela's active schedule.
