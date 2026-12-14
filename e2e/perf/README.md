# Lighthouse baseline (Phase 9d)

Measures home, a category, a product and (when one is published) a landing page on staging, mobile, simulated
throttling, 5 runs each, and writes per-run JSONs, `summary.json` and `summary.md`.

```bash
STAGING_AUTH_FILE=~/.nesto-staging-auth node e2e/perf/lighthouse.mjs \
  --base https://staging.hagaleryonline.co.il --out <dir outside the repo> --runs 5
```

- Lighthouse runs through `npx --yes lighthouse@13.8.0` (npm cache only, not a dependency). Chrome: `CHROME_PATH`, else
  the Playwright Chromium.
- The Basic header is passed in a temp file, deleted at the end, and removed from every saved result. The run exits 1
  (and deletes the JSONs) if the header or the password is found in the output folder.
- Staging is a home computer behind a tunnel: the numbers are indicative, re-measure on the production server. Slugs
  are read through the gate from the public API and the sitemap. Staging only sees these runs; do not parallelize.
- `extras.mjs` adds cache headers of a hashed JS file, a font and a photo, and TTFB through the tunnel.
- Pure helpers in `summary.mjs` (`median`, `summarize`, `toMarkdown`), tested by `scripts/perf-summary.spec.mjs`.
