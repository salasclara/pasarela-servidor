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

## Not yet part of this slice
The existing Fancy photo selection/rights workflow, public web publisher, Facebook bridge, and analytics are not called by this discovery script. Article/image review and public publication remain separate steps. Before connecting this to an automated worker, validate its sources and outputs, verify the current image rights path, and run an approved end-to-end pilot on a new article. Do not enable recurring discovery or social sending from this branch.
