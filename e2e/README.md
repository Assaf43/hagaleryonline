# e2e: accessibility harness (Phase 9d-1)

Playwright (Chromium only) + `@axe-core/playwright` over 20 storefront pages and 11 admin screens, in six projects:
`mobile` (375), `tablet` (768), `desktop` (1280), each also `-dark` (the `hg-theme=dark` cookie). axe runs with the
tags `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa` (IS 5568 / WCAG AA). Automated checks only: keyboard order, focus,
announcements, reflow and the rest are the written manual pass (spec 9d).

```
e2e/
  playwright.config.ts   projects, BASE_URL / ADMIN_URL, STAGING_AUTH_FILE
  a11y/                  storefront.spec.ts, admin.spec.ts — one test per page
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

Never against the dev database or the dev ports. One-time: a separate database, migrated and seeded:

```bash
docker exec hagalery-postgres psql -U hagalery -d postgres -c "CREATE DATABASE hagalery_a11y"
export DATABASE_URL=postgresql://…/hagalery_a11y     # the dev URL with the database name changed
(cd apps/api && npx prisma migrate deploy && npx tsx prisma/seed.ts)
```

Each run:

```bash
npm run build
node e2e/stack/start-stack.mjs            # API :3100, storefront :4400, admin :4401 (A11Y_*_PORT to change)
# a fresh invite for the a11y Super Admin (create-super-admin the first time, replace-super-admin after):
(cd apps/api && ADMIN_URL=http://localhost:4401 node dist/cli.js replace-super-admin --email a11y-ci@example.test --name "A11y CI")
export A11Y_ADMIN_INVITE=<the printed link> BASE_URL=http://localhost:4400 ADMIN_URL=http://localhost:4401
npm run test:a11y                         # all six projects; --project=desktop for one
node e2e/stack/stop-stack.mjs             # stops exactly the PIDs start-stack wrote to e2e/.stack/pids.json
```

`start-stack.mjs` refuses to start when a port is taken or `e2e/.stack/pids.json` exists, waits up to 90 s for
`/api/health` and both ports, and stops everything it started when something does not come up. The stack runs with
`NODE_ENV=development`, the payment sandbox and the mock e-mail / SMS / invoice / marketing providers, the outbox
worker off, relaxed per-IP limits (every request comes from one IP), photos in a temp folder, and a TOTP key of the run.
The storefront is the SSR build served in-process by `stack/store-server.mjs`; it and `stack/admin-server.mjs` proxy
`/api` and `/media` to the API, as Caddy does on staging.

### What the global setup creates (generated test values only)

- **Admin:** accepts `A11Y_ADMIN_INVITE`, sets a random password, enrols TOTP, saves `.auth/admin.json`.
- **Customer:** signs up through `/api/account/*` with the codes read from the dev message viewer
  (`/api/admin/dev/messages`, only while the e-mail and SMS providers are mock), saves `.auth/customer.json`. Without
  the viewer (behind Caddy it answers 404) the account page is skipped.
- **Data:** a published, noindex landing page `a11y-collection` (one gray content image), a paid guest order
  (confirmation page, admin order view) and a second order left pending (sandbox payment page); a made-to-order
  variant is used so repeated runs never run out of stock. Slugs come from the public API. All in `.auth/fixtures.json`.

## Allow-list

`e2e/a11y-allowlist.json`: `{ "rule", "page", "reason", "removedBy" }`, `page` one of `support/page-ids.mjs`
(`store.<page>` / `admin.<page>`). `scripts/a11y-allowlist.spec.mjs` checks the shape and the page ids; the run fails a
stale entry. Add an entry only for a real violation that is not a tiny fix, with a concrete reason and the task that
removes it.

## Staging (not run in 9d-1)

The staging run is read through the basic-auth gate: `STAGING_AUTH_FILE=<curl config>` (guide `staging-auth-file.md`)
gives Playwright the credentials; traces are then off so the credentials never land in a trace file
(`screenshot: only-on-failure` stays). `BASE_URL=https://staging.hagaleryonline.co.il`,
`ADMIN_URL=https://admin-staging.hagaleryonline.co.il`.

The admin on staging is **the owner's own sign-in**, never an invite and never `npx playwright codegen --save-storage`:
run with `A11Y_ADMIN_HEADED=1`; the setup opens a visible browser at the admin login, the owner signs in (password and
2FA) within 10 minutes, and the setup saves the session to `e2e/.auth/admin.json`. That folder is git-ignored; delete
it right after the run (`rm -rf e2e/.auth`). On staging the dev message viewer is behind Caddy's 404, so no customer is
created and the account page is skipped. Note that the setup writes test data (a landing page, a paid and a pending
sandbox order) — agree with the owner before a staging run.
