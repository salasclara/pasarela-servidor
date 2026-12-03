# Fancy HOME visual profile and review pipeline v1

Fancy HOME reuses the existing measured discovery and editorial pipeline. This change adds the HOME visual profile and a separate brand-aware generation, review, composition and private-staging path.

## Draft metadata

Each generated article proposal carries:
- `artStyle`: one of six Fancy HOME styles.
- `visualPolicyVersion`: `FANCY_HOME_ART_DIRECTION_V1`.
- `visualBrief`: the scene direction for image generation.

The styles are Interior Design Editorial, Home Organization, Product Styling, Lifestyle Home, Luxury Detail and Before & After.

## Visual workflow

When the visual feature flag is enabled after review storage and credentials are configured:
1. Reserve one attempt per article slug in `fancy_home_ai_visual_attempts_v1`. Existing attempts, including uncertain requests, are never retried.
2. Generate one 1024×1536 JPEG using the existing GPT Image model configuration.
3. Evaluate it with Claude Sonnet 4.6. It must pass relevance, editorial quality, composition, material fidelity, lighting and realism scoring at 85/100 or higher, and explicit checks for misleading products and critical defects.
4. Store the original JPEG and its SHA-256 in PostgreSQL; compose 1080×1350 feed and 1080×1920 story files with Fancy branding and local luminance-only enhancement.
5. Save the article, original image and both compositions to the private review branch, with hashes and the AI disclosure. Neither web nor social publication is approved by this save.

Before-and-after images are blocked for generation and need real, matched images. Specific retail products require the authorized image of that exact product; the generative prompt permits only unbranded illustrative objects.

## Cost and activation gates

The discovery, editorial generation, visual generation and private review save are controlled by separate flags. Visual generation remains off unless `FANCY_HOME_AI_VISUAL_ENABLED=yes`; it also refuses to make a model call unless `FANCY_HOME_SAVE_REVIEW=yes` and the private review token are present. The runner still requires its existing discovery and editorial-generation flags, plus the configured PostgreSQL connection and model keys. No flags were changed in Railway and no image call was made during implementation.

## Reuse boundary and operational state

The new Fancy adapter reuses the tested JPEG decoder and conservative local enhancement algorithm from the Pasarela implementation. It uses Fancy-specific attempt storage, evaluation criteria and layout so the Pasarela pilot's tables and brand treatment remain untouched.

- No live API generation or Meta publication has been performed from this change.
- No production scheduler or web publisher is enabled by this change.
- The separate web-first distribution transition PR remains a draft pending its Meta, image-hosting and reconciliation checks.
