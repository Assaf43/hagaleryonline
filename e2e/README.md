# e2e: accessibility harness (Phase 9d-1)

Playwright (Chromium only) + `@axe-core/playwright` over 20 storefront pages and 11 admin screens, in six projects:
`mobile` (375), `tablet` (768), `desktop` (1280), each also `-dark` (the `hg-theme=dark` cookie). axe runs with the
tags `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa` (IS 5568 / WCAG AA). Since 9d-2 two more specs hold the fixes of
the manual pass (`dev/reports/9d/pass-storefront.md`, `pass-admin.md`): keyboard behaviour and page structure. What
only a person can judge (NVDA by ear, the look at 200 % zoom) stays in the written pass.

```
e2e/
  playwright.config.ts   projects, BASE_URL / ADMIN_URL, STAGING_AUTH_FILE
  a11y/                  storefront.spec.ts, admin.spec.ts — one axe test per page
                         keyboard.spec.ts — skip link, focus not hidden under the sticky header (F-01), filters panel
                           trap (F-02), chip removal (F-03), mega-menu Escape (desktop), sign-in errors (F-05),
                           cart removal focus, returns empty submit
                         structure.spec.ts — per store page (desktop project): lang / dir, one h1, no heading
                           skips, one banner / main / contentinfo, no sideways scroll at 640 and 320 px; small
                           links ≥ 24 × 24 (mobile and desktop)
  support/               pages.ts (the pages), page-ids.mjs, axe.ts, allowlist.mjs, auth-file.mjs, global-setup.ts
  stack/                 start-stack.mjs / stop-stack.mjs: the local stack from the production builds
  a11y-allowlist.json    accepted violations, each with a reason and the task that removes it
  .auth/ .stack/ test-results/ playwright-report/   git-ignored
```

## Each test

Opens the page (after its setup, e.g. a product put in the cart), waits for `networkidle` and a visible `h1`, checks
it was not redirected and that the dark projects render dark, runs axe, drops the allow-listed `(rule, page)` pairs
and fails on anything left (rule, impact, count, first three targets) — or on an allow-list entry whose rule no
longer fires on its page (stale: remove it). The full axe result is attached to the HTML report.

## Run it locally

Never against the dev database or the dev ports. `start-stack.mjs`, `admin-invite.mjs` and the global setup refuse a
`DATABASE_URL` whose database name does not end in `_a11y`. One-time: a separate database, migrated and seeded (the
override is inline on each line on purpose; never export the dev URL):

```bash
docker exec hagalery-postgres psql -U hagalery -d postgres -c "CREATE DATABASE hagalery_a11y"
(cd apps/api && DATABASE_URL=postgresql://…/hagalery_a11y npx prisma migrate deploy)
(cd apps/api && DATABASE_URL=postgresql://…/hagalery_a11y npx tsx prisma/seed.ts)
```

Each run:

```bash
npm run build
DATABASE_URL=postgresql://…/hagalery_a11y node e2e/stack/start-stack.mjs   # API :3100, store :4400, admin :4401
DATABASE_URL=postgresql://…/hagalery_a11y BASE_URL=http://localhost:4400 ADMIN_URL=http://localhost:4401 npm run test:a11y
node e2e/stack/stop-stack.mjs             # stops exactly the PIDs start-stack wrote to e2e/.stack/pids.json
```

With `DATABASE_URL` set the global setup gets the a11y Super Admin's invite itself (`e2e/stack/admin-invite.mjs`:
`create-super-admin` the first time, `replace-super-admin` after, e-mail `a11y-ci@example.test`). To get the link by
hand instead and pass it as `A11Y_ADMIN_INVITE`:

```bash
DATABASE_URL=postgresql://…/hagalery_a11y ADMIN_URL=http://localhost:4401 node e2e/stack/admin-invite.mjs
# or the CLI directly, always with the inline override:
(cd apps/api && DATABASE_URL=postgresql://…/hagalery_a11y ADMIN_URL=http://localhost:4401 node dist/cli.js create-super-admin --email a11y-ci@example.test --name "A11y CI")
(cd apps/api && DATABASE_URL=postgresql://…/hagalery_a11y ADMIN_URL=http://localhost:4401 node dist/cli.js replace-super-admin --email a11y-ci@example.test --name "A11y CI")
```

`A11Y_ADMIN_HEADED=1` (local stack only): instead of the invite, the setup opens a visible browser at the admin login
and continues once a person has signed in (10 minutes max); the session is saved to `e2e/.auth/admin.json`
(git-ignored; delete the folder after the run). It never points at staging: in local mode (`A11Y_TARGET` unset or
`local`) the config refuses a `BASE_URL` / `ADMIN_URL` that is not `localhost`, `127.0.0.1` or `[::1]` and refuses a
set `STAGING_AUTH_FILE`, because the local setup writes data. The signed-in admin screens on staging are covered by the
auditor by hand, with the owner signed in.

`start-stack.mjs` refuses to start when a port is taken or `e2e/.stack/pids.json` exists, waits up to 90 s for
`/api/health` and both ports, and stops everything it started when something does not come up. The stack runs with
`NODE_ENV=development`, the payment sandbox and the mock e-mail / SMS / invoice / marketing providers, the outbox
worker off, relaxed per-IP limits (every request comes from one IP), photos in a temp folder, and a TOTP key of the run.
The storefront is the SSR build served in-process by `stack/store-server.mjs`; it and `stack/admin-server.mjs` proxy
`/api` and `/media` to the API, as Caddy does on staging.

### What the global setup creates (generated test values only)

- **Admin:** accepts `A11Y_ADMIN_INVITE` (or one from `admin-invite.mjs`), sets a random password, enrols TOTP,
  saves `.auth/admin.json`.
- **Customer:** signs up through `/api/account/*` with the codes read from the dev message viewer
  (`/api/admin/dev/messages`, only while the e-mail and SMS providers are mock), saves `.auth/customer.json`. Without
  the viewer (behind Caddy it answers 404) the account page is skipped.
- **Data:** a published, noindex landing page `a11y-collection` (one gray content image), a paid guest order
  (confirmation page, admin order view) and a second order left pending (sandbox payment page); a made-to-order
  variant is used so repeated runs never run out of stock. Slugs come from the public API. All in `.auth/fixtures.json`.

## CI

The `a11y` job in `.github/workflows/ci.yml` runs on every pull request and push after `check`: Postgres 18 with the
`hagalery_a11y` database, `npm run build`, migrate and seed, Chromium, `start-stack.mjs`, then
`npm run test:a11y -- --project=mobile --project=tablet --project=desktop --project=mobile-dark` (four of the six
projects; `tablet-dark` and `desktop-dark` run only locally), and always `stop-stack.mjs`. On failure the HTML report
is uploaded as the artifact `a11y-playwright-report` (run page → Artifacts, kept 14 days) and the stack logs are
printed. The job uses only throwaway literal values marked `ci-test-only` (no `.env`, no secrets, no staging); the
`publish` job waits for it.

## Allow-list

`e2e/a11y-allowlist.json`: `{ "rule", "page", "reason", "removedBy" }` and optionally `"projects": ["mobile", …]`
(one or more of the six project names) to apply it only there; `page` one of `support/page-ids.mjs`
(`store.<page>` / `admin.<page>`). An entry is applied, and judged stale, only in its projects. `scripts/a11y-allowlist.spec.mjs` checks the shape and the page ids; the run fails a
stale entry. Add an entry only for a real violation that is not a tiny fix, with a concrete reason and the task that
removes it.

## Staging: read-only (`A11Y_TARGET=staging`, not run in 9d-1)

```bash
A11Y_TARGET=staging STAGING_AUTH_FILE=<curl config> \
  BASE_URL=https://staging.hagaleryonline.co.il ADMIN_URL=https://admin-staging.hagaleryonline.co.il npm run test:a11y
```

The config refuses to start without `STAGING_AUTH_FILE` (guide `staging-auth-file.md`) or with a non-https address.
In this mode the global setup makes **no writes**: no sign-in, no Super Admin, no customer, no image, landing page or
order, no database. The fixtures come from public GET endpoints only (catalog, rooms, and a live landing page from
`/api/seo/sitemap`, if any). Only pages reachable without creating data run — the public storefront pages and the
admin login. The others (cart with an item, checkout, sandbox payment, confirmation, account, every signed-in admin
screen, and the landing page when none is live) are skipped with the reason
"skipped on staging: needs setup data (covered by CI and the auditor by hand)", shown in the list and HTML reports.
`npx playwright test -c e2e/playwright.config.ts --list --reporter=json` shows the split without running anything (the landing page is decided at run time, once the sitemap is read).

The basic-auth credentials go to each host only (`httpCredentials.origin`), and traces are off whenever the auth file
is set, so they never land in a trace file (`screenshot: only-on-failure` stays).
