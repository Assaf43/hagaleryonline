# Operating NESTO in production (operator entry point)

Run everything from the repository root on the server. Details: [caddy/README.md](caddy/README.md) (proxy, headers,
validation) and [backup/README.md](backup/README.md) (backups, restore). Secrets live only in the env file
(`deploy/env.prod.example` is the template); never put them on a command line or in git.

## Build, deploy, roll back

```sh
deploy/build.sh <tag>      # builds nesto-app, nesto-caddy, nesto-backup at <tag>
deploy/deploy.sh <tag>     # env check -> infra -> setup services -> migrate gate -> health gate; keeps the previous tag
deploy/rollback.sh         # redeploys the previous tag without migrating (the schema is expand-only)
```

Environment of `deploy.sh` / `rollback.sh` (optional, except that `deploy.sh` needs an env file from one of the first
two):

- `DEPLOY_COMPOSE_ARGS` - compose arguments, default `-f docker-compose.prod.yml` (add `--env-file <file>` here).
- `DEPLOY_ENV_FILE` - the env file `deploy.sh` checks first, default the `--env-file` of `DEPLOY_COMPOSE_ARGS`.
- `DEPLOY_INFRA_SERVICES` - services started first, default `postgres`.
- `DEPLOY_SETUP_SERVICES` - one-shot services run once before the migration, default none.
- `DEPLOY_STATE_DIR` - current / previous tag and the lock, default `deploy/state`.

Env check (before anything changes): `deploy.sh` runs `deploy/check-env.mjs` in the new `nesto-app` image (no network,
no capabilities, read-only root, the caller's uid; the env file, every `-f` / `--file` compose file of
`DEPLOY_COMPOSE_ARGS` in order (default `docker-compose.prod.yml`; a missing one stops the deploy) and
`deploy/cloudflare-ips.txt` mounted read-only; the caller's `EDGE_MODE`, when set, passed by name). It lists every
problem at once and refuses when:

- `SITE_HOST`, `SITE_URL`, `STOREFRONT_URL` and `NG_ALLOWED_HOSTS` disagree, or `ADMIN_HOST` and `ADMIN_URL` do (any
  of them missing counts too);
- `TRUST_PROXY` is not the compose file's edge subnet (`networks.edge`);
- `CADDY_ENV` is missing or not production / staging / rehearsal, or does not match `APP_ENV` (production on both or
  on neither; an empty `APP_ENV` is production), or `SEO_INDEXING` is not `true` exactly when `APP_ENV` is production;
- `CADDY_TLS` is set to anything but `origin`, `auto` or `internal`;
- `EDGE_MODE` is not `cloudflare-ip` (the default) or `tunnel`, or the caller's `EDGE_MODE` differs from the env
  file's (the env file decides);
- with `EDGE_MODE=tunnel` (decision 113, staging only; refused on production until 9f and on the rehearsal):
  `CADDY_TLS` is not `internal`, `CF_TRUSTED_RANGES` is not exactly one `/32` equal to the `cloudflared`
  `ipv4_address` on the edge network in the compose files (inside the edge subnet), `CLOUDFLARED_TOKEN` is empty, or
  the merged `caddy` service still publishes a port (only `ports: !reset []` / `!override` in an overlay removes the
  production ports; what the check cannot read counts as published); the Origin CA and `cloudflare-ips.txt` rules
  below are skipped;
- an overlay gives `networks.edge` another subnet;
- on staging and production (`EDGE_MODE=cloudflare-ip`): `CF_TRUSTED_RANGES` is not exactly the set of `deploy/cloudflare-ips.txt` (an extra or a
  missing range is refused; order and spacing are free), `CADDY_TLS` is not `origin`, or `CADDY_ORIGIN_DIR` is empty or
  the repo's `no-origin` folder;
- on the rehearsal: `SITE_HOST` or `ADMIN_HOST` is not `localhost` / `*.localhost`, or `CADDY_TLS` is not `auto` (or
  empty);
- on staging: `STAGING_AUTH_USER` or `STAGING_AUTH_HASH` is empty;
- `STAGING_AUTH_HASH` would not reach Caddy intact (a `$` outside single quotes that is not written `$$`: Compose
  would expand it), or is not a bcrypt hash (`$2a$` / `$2b$` / `$2y$`, cost, 53 characters).

It names keys and rules, never values. From the host: `node deploy/check-env.mjs <env-file>`. The container runs with
`--cap-drop ALL`, so even root cannot read a 0600 env file owned by another user: the env file must be owned by the
user who runs `deploy.sh` (root on the server).

Stale lock: if a deploy was killed, `deploy/state/.lock` stays behind. When no deploy is running, `rmdir` it.

Failed migration (Prisma P3009): Prisma does not wrap a migration in a transaction. First undo whatever the failed
migration already applied, then mark it with `npx prisma migrate resolve --rolled-back <name>` (the deploy output
prints the full command). Until then every later migrate refuses to run; the old version keeps serving.

## Home staging (decision 113)

Staging runs on the owner's home computer (WSL2 distro `nesto`, Cloudflare Tunnel, no published port) and deploys
itself: `nesto-pull` checks the `:staging` image on GHCR every 3 minutes and runs `deploy.sh` with the
`deploy/home/docker-compose.home.yml` overlay. Setup, helpers and checks: [home/README.md](home/README.md) and
[home/checklist.md](home/checklist.md). Hosts: `staging.hagaleryonline.co.il` and `admin-staging.hagaleryonline.co.il`,
both behind the staging gate (basic auth except `/api/health` and `/robots.txt`, `X-Robots-Tag: noindex, nofollow`).
Live since 2026-12-12; the bring-up results are in the 9c-2 PR and the checklist.

**Cloudflare cache rules** (free plan, in this order; the same rules go on production in 9f):

1. Bypass cache: `(starts_with(http.request.uri.path, "/api/")) or (http.request.uri.path eq "/robots.txt")`.
   `/robots.txt` is there because Cloudflare caches `.txt` by default (hours, from its browser TTL): the uptime monitor
   on `/robots.txt` stayed "up" through a tunnel outage, and a cached `Disallow: /` could linger after the production
   switch.
2. `/media/` and `/static-media/` eligible for cache, edge TTL "respect origin".

HTML keeps the default (not cached); no "cache everything" rule. Also: Always HTTPS, TLS 1.2 minimum, Automatic HTTPS
Rewrites on, HSTS off at Cloudflare (Caddy sends it), Rocket Loader, E-mail Obfuscation, Cloudflare Fonts and Bot Fight
Mode off.

**Restore on staging** (identity on stdin, never in a file on the home computer): `nesto-restore check` (restore-db into a
temporary DB and compare row counts), `nesto-restore drill [--order <n>]` (the full disaster drill) and
`nesto-restore media --prefix media/public/<prefix>` (restore one media prefix from the backup bucket; existing objects
are skipped). Backups on the same computer are a code proof, not a disaster copy; the off-site bucket is 9f.

**Images and the pointer (spec 9c.4):** CI (`.github/workflows/ci.yml`, job `publish`) pushes
`ghcr.io/assaf43/nesto-{app,caddy,backup}:<sha>` on every push to `main` and on a manual run from any branch, never
`latest`. Only a push to `main` moves `:staging` (job `staging`: caddy, backup, then app; only while that sha is still
the head of `main`, so an older run never moves it back). **Remote rollback:** run the `Staging pin` workflow
(`.github/workflows/staging-pin.yml`) with a full 40-character sha of `main` that CI already published; it refuses
anything else, and the home computer deploys it within about 3 minutes. The next push to `main` moves `:staging`
forward again, and so can a CI run of `main` that is still in progress: wait for `main`'s run to finish before pinning.
If the newest merge's CI fails, `:staging` stays on the last sha it moved to; use the pin workflow to move it by hand.
After a pin, confirm two things: the `Staging pin` run finished green, not "cancelled" (GitHub keeps one pending run
per concurrency group, so a merge's pointer move that queues behind it can cancel a pending pin without notice), and
`nesto-staging status` on the home computer shows the pinned sha within about 5 minutes.

## CLI inside the image

`npm run admin` does not exist in the pruned image. Run the compiled CLI in a one-off container:

```sh
IMAGE_TAG=<tag> docker compose -f docker-compose.prod.yml --env-file <file> run --rm --no-deps api \
  node apps/api/dist/cli.js <command> [options]
```

Commands: `create-super-admin --email <e-mail> --name "<name>"` (prints an invite link), `apply-db-grants`,
`copy-media-to-s3 [--dry-run]`, `seal-order-tokens`. Pass the e-mail only at runtime.

## Backups

Restart the backup service after changing its env or keys: `IMAGE_TAG=<tag> docker compose -f docker-compose.prod.yml
--env-file <file> up -d --no-deps backup`.
