# Home staging kit (spec 9c.1, NFR-12, decision 113)

Staging runs on the owner's home Windows computer, inside the WSL2 distro `nesto` (Ubuntu 24.04, systemd, Docker
Engine from Docker's apt repository). It is reached **only** through Cloudflare Tunnel and deployed by a pull timer
from GHCR. Test data only: never a production secret, real customer, order or payment on this machine. Step by step
with the expected output of each check: [checklist.md](checklist.md).

| File                                 | Where it runs                                                    | What it does                                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `setup-windows.ps1`                  | Windows, administrator, once (idempotent)                        | WSL checks and `.wslconfig` caps, the distro, the keepalive task (D1), key-only SSH from the dev computer (D2), active hours |
| `setup-wsl.sh`                       | `nesto`, root, once (idempotent; again after the helpers change) | `wsl.conf`, security updates, Docker, time zone, `/opt/nesto`, the helpers, `nesto-pull.timer`                               |
| `docker-compose.home.yml`            | with `docker-compose.prod.yml`, project `nesto`                  | no published port, `cloudflared`, MinIO, internal TLS                                                                        |
| `minio-staging-setup.sh`             | the `minio-setup` one-shot                                       | the `nesto-stg-*` buckets, their rules and the three users                                                                   |
| `nesto-pull` + `.service` + `.timer` | systemd, every 3 minutes                                         | the deployer                                                                                                                 |
| `nesto-staging`                      | root (`sudo`)                                                    | status, manual deploy, rollback, pause, smoke test, logs                                                                     |
| `nesto-env`                          | root                                                             | the env file: init, set, staging login, check                                                                                |
| `nesto-restore`                      | root                                                             | restore check and the disaster drill (identity on stdin)                                                                     |
| `nesto-keepalive`                    | the scheduled task                                               | keeps the distro up with no one signed in                                                                                    |
| `nesto-lib.sh`                       | sourced by the four helpers                                      | paths, compose arguments, deploy + smoke + rollback, prune                                                                   |

## Layout inside `nesto`

```
/opt/nesto/app/      public clone (git checkout --detach <sha> of the running version)
/opt/nesto/env/      0700: staging.env (0600 root), smoke-auth (0600 root, curl -K format),
                     caddy-ca/ (0700): root.key (0600 root), root.crt (0644): the staging root (nesto-env init-ca)
/opt/nesto/state/    current, previous, last-seen, failed-digests, last-refusal, history, pause, .lock (deploy.sh),
                     .pull.lock
/opt/nesto/bin/      the helpers (root 0755); nesto-staging / nesto-env / nesto-restore are linked into /usr/local/sbin
/opt/nesto/log/      pull.log (shas, digests and step names only; weekly rotation, /etc/logrotate.d/nesto)
```

## The overlay

- **No published port.** `caddy` has `ports: !reset []` (Compose 2.24+, checked by `setup-wsl.sh`); no service of the
  merged config publishes anything, not even the MinIO console. WSL runs NAT networking (never mirrored) and there is
  no Windows portproxy, so nothing of staging listens on the home network or the router.
- **cloudflared** (`cloudflare/cloudflared`, pinned by tag and digest) runs `tunnel --no-autoupdate run` with the token
  from the env file (`TUNNEL_TOKEN: ${CLOUDFLARED_TOKEN:?}`). It has the fixed address `172.31.240.250` on `edge`;
  the overlay limits Docker's dynamic addresses on `edge` to `172.31.240.0/25`, so no other container can get it.
  Caddy trusts `CF-Connecting-IP` from that address only (`CF_TRUSTED_RANGES=172.31.240.250/32`).
- **TLS cloudflared -> Caddy.** `CADDY_TLS=internal` with `skip_install_trust`, rooted in a **pre-generated staging
  root**: `nesto-env init staging` (or `nesto-env init-ca`, idempotent) writes `/opt/nesto/env/caddy-ca/root.key`
  (EC P-256, `0600 root`) and `root.crt` (`0644`, CA, 10 years). `deploy/caddy/pki-internal.caddy` (imported in the
  global options only when `CADDY_TLS=internal`) makes Caddy's local CA use that root; Caddy still makes its own
  intermediate under `/data`. The overlay mounts `root.crt` and `root.key` read-only into **caddy only** (at
  `/etc/nesto-ca/`), and only `root.crt` into cloudflared (also `/etc/nesto-ca/root.crt`). The tunnel's public
  hostnames (Cloudflare dashboard) point at `https://caddy:443` with **Origin Server Name** = the host and **CA Pool** =
  `/etc/nesto-ca/root.crt`. **No TLS Verify** stays off. Every mount is `create_host_path: false`: a missing file stops
  the start instead of Docker making an empty folder.
- **cloudflared runs as the image's own unprivileged user**, `cap_drop: [ALL]`, read-only root file system,
  `no-new-privileges`, with no Caddy volume: the public `root.crt` is all it reads, so it never sees a private key.
- **First bring-up order:** the root exists before anything starts (`nesto-env init`), so the CA Pool can be set in the
  dashboard before the first deploy; nothing has to be restarted afterwards.
- **MinIO** holds the three staging buckets on the WSL disk (C:). A deliberate, staging-only exception to "MinIO is a
  test double" (this machine holds test data only); never in `docker-compose.prod.yml` or on production. Backups on
  the same computer are a code proof, not a disaster copy (the off-site bucket is 9f).

## The deployer (`nesto-pull`)

Every 3 minutes (`RandomizedDelaySec=30`), under `state/.pull.lock` (a second run waits, up to 30 minutes). Every
`deploy.sh` / `rollback.sh` on this computer runs under that lock, so once it is held a leftover `state/.lock` (deploy.sh's
own lock, left by `wsl --shutdown` or a Windows Update reboot in the middle of a deploy) is stale and is removed (logged
"removed a stale deploy lock"); otherwise every later deploy would fail and every new digest be recorded as failed.

1. Nothing happens when `state/pause` exists, when the `:staging` digest of `ghcr.io/assaf43/nesto-app` equals
   `state/last-seen`, or when it is in `state/failed-digests`.
2. The registry is read anonymously (`ghcr.io/token`, then the v2 manifest API; OCI index or manifest list, the
   linux/amd64 config blob). The token goes to curl on stdin, never on a command line. Every body is checked against
   its digest.
3. The `org.opencontainers.image.revision` label gives the sha. It must be an ancestor of `origin/main` (fetched from
   the public repo), and `nesto-caddy:<sha>` / `nesto-backup:<sha>` must exist with the same label.
4. All three are pulled **by digest**, retagged `nesto-*:<sha>`, and the `ghcr.io/...@sha256:` reference is removed
   (with the containerd image store it would keep every image named, so the prune could never reclaim it); `app/` is
   checked out at the sha (a failed checkout stops here: no deploy with the old scripts).
5. `deploy/deploy.sh <sha>` with `DEPLOY_COMPOSE_ARGS="-p nesto -f docker-compose.prod.yml -f
deploy/home/docker-compose.home.yml --env-file /opt/nesto/env/staging.env"`, `DEPLOY_INFRA_SERVICES="postgres minio
cloudflared"`, `DEPLOY_SETUP_SERVICES=minio-setup`, `DEPLOY_STATE_DIR=/opt/nesto/state`, `DEPLOY_ENV_FILE`,
   `EDGE_MODE=tunnel`.
6. The smoke test. A failure checks the previous sha out again first, then runs **its** `rollback.sh` with its own
   compose files.
7. A failed deploy or smoke test adds the digest to `failed-digests`: it is not retried until `:staging` moves (or
   `nesto-staging clear-failed`). A failed pull, fetch or registry read is retried on the next run. A refusal of step 3
   (no label, not on main, an image missing) is retried every run too, but logged once per digest
   (`state/last-refusal`).
8. Old image sets are removed, keeping `current`, `previous` and the last 3 deployed (about 2.6 GB each), then
   `last-seen` is written.

**Smoke test** (`nesto-staging smoke`): the host's `curl` runs inside Caddy's network namespace (`nsenter -t <caddy
pid> -n`), so `--resolve <host>:443:127.0.0.1` reaches Caddy without publishing anything; the certificate is verified
against the staging root (`/opt/nesto/env/caddy-ca/root.crt`), and the staging login comes from
`-K /opt/nesto/env/smoke-auth`. Expected 200 on `/`,
a product page (the first one of `/api/products`), `/cart`, `/api/health` (with `"db":"up"`) and the admin `/login`,
plus `X-Robots-Tag` on both hosts.

## Commands (inside `nesto`, as root)

```sh
nesto-staging status
nesto-staging deploy <sha> [--allow-unmerged]   # --allow-unmerged: the first bring-up from the 9c-2 branch only
nesto-staging rollback [<sha>]
nesto-staging pause | resume | clear-failed
nesto-staging smoke
nesto-staging logs [service|pull]

nesto-env init staging          # once; refuses to overwrite; then makes the staging root (init-ca)
nesto-env init-ca               # the staging root alone (keeps an existing pair; refuses half a pair)
nesto-env set CLOUDFLARED_TOKEN # the owner types it; also BACKUP_AGE_RECIPIENT (age1...), ALERT_EMAIL
nesto-env set-staging-auth      # user, password twice -> bcrypt hash in the env file + smoke-auth
nesto-env check                 # check-env.mjs (both compose files, in the nesto-app image) + every ${X:?} has a value

nesto-restore check  < <staging age identity file>   # restore-db into a temporary DB, then drop it
nesto-restore drill [--order <n>] < <identity file>   # the full disaster drill (plan Task 14)
```

**Manual deploy:** `nesto-staging deploy <sha>` pulls `ghcr.io/assaf43/nesto-*:<sha>` **by tag**, without the checks
`nesto-pull` makes (the revision label of each image, the digest behind `:staging`). It still requires the sha to be on
`main` (unless `--allow-unmerged`). Use it for a sha you published yourself; the timer is the checked path.

`nesto-env` never prints a value. Every value it writes is in single quotes, so Compose takes it literally (the
bcrypt hash's `$` survives). **`smoke-auth`** holds the plain staging login for the smoke test only (test data, root
0600); the env file holds only its hash. `docker compose config` prints interpolated values, the tunnel token included:
the helpers never run it, and nobody should paste its output anywhere.

**Restore identity:** the staging `age` private key comes on stdin (pasted: Ctrl-D; nothing is echoed) into
`/dev/shm/nesto-restore-XXXX/identity` (tmpfs, 0400, the backup image's uid), is mounted read-only into a one-off
`backup` container and is deleted when the script ends, also on failure. The backup-reader key comes from the env
file: a staging simplification (9f keeps the reader key off the server).

**Updating the helpers:** they are copied from the clone by `setup-wsl.sh`. After a change in `deploy/home/`, run
`bash /opt/nesto/app/deploy/home/setup-wsl.sh` again (the deployer never replaces itself).

## Accepted risk

Malware on the owner's Windows user could read the WSL disk: the impact is test data and the tunnel token. If that is
ever suspected, delete the tunnel in the Cloudflare dashboard; that ends it.
