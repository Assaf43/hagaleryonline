# Lighthouse baseline (Phase 9d)

Measures home, a category, a product and (when one is published) a landing page on staging, mobile, simulated
throttling, 5 runs each, and writes per-run JSONs, `summary.json` and `summary.md`.

```bash
STAGING_AUTH_FILE=~/.nesto-staging-auth node e2e/perf/lighthouse.mjs \
  --base https://staging.hagaleryonline.co.il --out <dir outside the repo> --runs 5
```

- Lighthouse runs through `npx --yes lighthouse@13.8.0` (npm cache only, not a dependency). Chrome: `CHROME_PATH`, else
  the Playwright Chromium.
- Windows: the Playwright Chromium fails to launch under Lighthouse (`spawn UNKNOWN`); set `CHROME_PATH` to the system
  Chrome. A one-off "Failed to fetch browser webSocket URL" is Chrome starting slowly: run again.
- Local before / after (9d-2): against the local stack, `--base http://localhost:4400` with a dummy auth file
  (`user = "local:local-not-a-secret"`; nothing is sent to staging). Results: `dev/reports/9d/local-9d2/`.
- The Basic header is passed in a temp file, deleted at the end, and removed from every saved result. The run exits 1
  (and deletes the files it wrote) if the header or the password is found in them (`leak-check.mjs`, tested by
  `scripts/perf-leak-check.spec.mjs`).
- Staging is a home computer behind a tunnel: the numbers are indicative, re-measure on the production server. Slugs
  are read through the gate from the public API and the sitemap. Staging only sees these runs; do not parallelize.
- `extras.mjs` adds cache headers of a hashed JS file, a font and a photo, and TTFB through the tunnel.
- Pure helpers in `summary.mjs` (`median`, `summarize`, `toMarkdown`), tested by `scripts/perf-summary.spec.mjs`.

## Flicker between pages (`flicker.mjs`)

Measures (does not fix) what changes on screen between pages: home (first load) → category (header link; the drawer
at 375) → product (first card) → home (logo) → back → forward, at 375 and 1280, light and dark, `--passes` times each.

```bash
STAGING_AUTH_FILE=~/.nesto-staging-auth node e2e/perf/flicker.mjs \
  --base https://staging.hagaleryonline.co.il --out <dir outside the repo> --passes 2
```

- Per step, in `measurements.json`: full document load or router navigation, the API / font requests the browser
  made, on a full load the SSR transfer-state URLs and the browser requests that repeated them (transfer-cache misses),
  `data-theme` changes, font `loadingdone`, layout shifts with their sources, a `<main>` timeline (text length, height,
  photos, product links) with the intervals it held no content, and CDP screencast frames for the first second
  (luminance below the header; uniform = blank), drawn as `strip-*.png`. One video per flow (`video-*.webm`).
- Read-only (no sign-in, cart or forms). Basic auth goes only through Playwright's `httpCredentials` for the one origin;
  no HAR and no traces. Frames are decoded with `sharp` (a root devDependency, the same version as the API's). At the
  end every file the run wrote under `--out` (videos and PNGs included) goes through the same leak check: a hit deletes
  them and exits 1. Frame offsets on the mobile category step start at the link tap, not at the drawer opening.
