# Home staging kit (spec 9c.1, NFR-12, decision 113)

Staging runs on the owner's home Windows computer, inside the WSL2 distro `nesto` (Ubuntu 24.04, systemd, Docker
Engine from Docker's apt repository). It is reached **only** through Cloudflare Tunnel and deployed by a pull timer
from GHCR. Test data only: never a production secret, real customer, order or payment on this machine. Step by step
with the expected output of each check: [checklist.md](checklist.md).

| File                                 | Where it runs                                                                     | What it does                                                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `setup-windows.ps1`                  | Windows, administrator, once (idempotent)                                         | WSL checks and `.wslconfig` caps, the distro, the keepalive task (D1), key-only SSH from the dev computer (D2), active hours |
| `setup-wsl.sh`                       | `nesto`, root, once (idempotent; again when `nesto-staging status` says `setup:`) | `wsl.conf`, security updates, Docker, time zone, `/opt/nesto`, the helpers, `nesto-pull.timer`                               |
| `docker-compose.home.yml`            | with `docker-compose.prod.yml`, project `nesto`                                   | no published port, `cloudflared`, MinIO, internal TLS                                                                        |
| `minio-staging-setup.sh`             | the `minio-setup` one-shot                                                        | the `nesto-stg-*` buckets, their rules and the three users                                                                   |
| `nesto-pull` + `.service` + `.timer` | systemd, every 3 minutes                                                          | the deployer                                                                                                                 |
| `nesto-staging`                      | root (`sudo`)                                                                     | status, manual deploy, rollback, pause, smoke test, logs                                                                     |
| `nesto-env`                          | root                                                                              | the env file: init, set, staging login, check                                                                                |
| `nesto-restore`                      | root                                                                              | restore check, the disaster drill and a media restore (identity on stdin)                                                    |
| `nesto-keepalive`                    | the scheduled task                                                                | keeps the distro up with no one signed in (task at boot, repeated every 5 minutes)                                           |
| `nesto-lib.sh`                       | sourced by the four helpers                                                       | paths, compose arguments, deploy + smoke + rollback, prune                                                                   |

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
  from the env file (`TUNNEL_TOKEN: ${CLOUDFLARED_TOKEN:?}`). It is on its own network `tunnel`
  (`172.31.241.0/24`, cloudflared and caddy only), never on `edge`, so it cannot reach the API, the storefront or
  MinIO directly. It has the fixed address `172.31.241.250` there; dynamic addresses on `tunnel` come only from
  `172.31.241.0/25`, so no other container can get it. Caddy trusts `CF-Connecting-IP` from that address only
  (`CF_TRUSTED_RANGES=172.31.241.250/32`); `TRUST_PROXY` stays the edge subnet (the API sees Caddy on `edge`). The
  tunnel route `https://caddy:443` resolves on `tunnel`.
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

1. Nothing happens when `state/pause` exists, while nothing is deployed yet (the first deploy is by hand:
   `nesto-staging deploy <sha> --first`, then `seed`, then `smoke`; logged once), when the `:staging` digest of
   `ghcr.io/assaf43/nesto-app` equals `state/last-seen`, or when it is in `state/failed-digests`. An unreadable
   pointer (registry or network down) is a warning logged once per outage and the run exits 0: nothing changed, the
   next run tries again, and a failed unit every 3 minutes would only bury real failures.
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
   compose files. `rollback.sh` makes the version it leaves `previous`; after a smoke-failure rollback the earlier
   `previous` is written back, so `nesto-staging rollback` never goes to the failed sha.
7. A failed deploy or smoke test adds the digest to `failed-digests`: it is not retried until `:staging` moves (or
   `nesto-staging clear-failed`). Its sha goes into `failed-shas`: `nesto-staging rollback` refuses it without
   `--force`, and the prune does not keep it for history's sake, so its images are removed. A failed pull, fetch or registry read is retried on the next run. A refusal of step 3
   (no label, not on main, an image missing) is retried every run too, but logged once per digest
   (`state/last-refusal`).
8. Old image sets are removed, keeping `current`, `previous` and the last 3 deployed (about 2.6 GB each; failed shas
   are not kept), then `last-seen` is written.

**Alerts (9d-1).** Two, independent of each other:

- **CI `staging-verify`** (after the `staging` job, on a push to `main`): polls `https://staging.hagaleryonline.co.il/api/health`
  every 30 s for up to 15 minutes until its `release` (the running build's `APP_VERSION`, shown on staging only) is the
  merged sha. Otherwise the job fails, so GitHub's "failed workflow" e-mail reaches the owner (guide
  `dev/guides/deploy-alert.md`). Every poll also reads `main`'s head: once `main` moved past this sha the job ends
  at once with a notice (the newer run checks). It catches everything: a failed or refused deploy, a pause, the ASUS
  or the tunnel down. **While staging is paused (`nesto-staging pause`), every merge fails this job and sends that
  e-mail, with the pause named in its message** — accepted, since the owner pauses on purpose; `nesto-staging resume`
  ends it.
- **The system screen**: right after a failed deploy or smoke test is recorded in `failed-digests`, `nesto-pull` posts
  one `staging_deploy` event (`staging deploy failed: <first 12 of the sha> at deploy|smoke`) from inside the `api`
  container of the release that still serves (`state/current`) to its own `/api/internal/error-events`; the token is
  read inside the container, never on a host command line. It shows on "תקלות ומצב המערכת" as "פריסה לסביבת הבדיקות"
  and triggers the usual alert e-mail (mock until 9f, so a `notification_log` row). If the post fails (the api is down
  too), `pull.log` says `could not report the failure to the system screen`; the CI job still fires.

A refusal (step 3) is not posted: only `pull.log`, `nesto-staging status` and the CI job show it.

**Smoke test** (`nesto-staging smoke`): the host's `curl` runs inside Caddy's network namespace (`nsenter -t <caddy
pid> -n`), so `--resolve <host>:443:127.0.0.1` reaches Caddy without publishing anything; the certificate is verified
against the staging root (`/opt/nesto/env/caddy-ca/root.crt`), and the staging login comes from
`-K /opt/nesto/env/smoke-auth`. Expected 200 on `/`,
a product page (the first one of `/api/products`), `/cart`, `/api/health` (with `"db":"up"`) and the admin `/login`,
plus `X-Robots-Tag` on both hosts.

## Commands (inside `nesto`, as root)

```sh
nesto-staging status
nesto-staging deploy <sha> [--allow-unmerged] [--first]
                                # --allow-unmerged: the first bring-up from the 9c-2 branch only
                                # --first: only while nothing is deployed; skips the smoke test (empty database)
nesto-staging seed              # dev catalog + localities, only into an empty catalog (after deploy --first)
nesto-staging rollback [<sha>] [--force]   # --force: also to a sha recorded as failed
nesto-staging pause | resume | clear-failed
nesto-staging smoke
nesto-staging logs [service|pull]

nesto-env init staging          # once; refuses to overwrite; then makes the staging root (init-ca)
nesto-env init-ca               # the staging root alone (keeps an existing pair; refuses half a pair)
nesto-env set CLOUDFLARED_TOKEN # the owner types it; also BACKUP_AGE_RECIPIENT (age1...), ALERT_EMAIL
nesto-env set-staging-auth      # user, password twice -> bcrypt hash in the env file + smoke-auth
nesto-env check                 # check-env.mjs (both compose files, in the nesto-app image; skipped and said so
                                # before the first deploy) + every ${X:?} has a value + file modes and owners

nesto-restore check  < <staging age identity file>   # restore-db into a temporary DB, then drop it
nesto-restore drill [--order <n>] < <identity file>   # the full disaster drill (plan Task 14)
nesto-restore media --prefix media/public/<prefix> < <identity file>   # restore one media prefix (existing objects skipped)
```

**First deploy** (empty database): `nesto-staging deploy <sha> --allow-unmerged --first` brings the version up
without the smoke test (it needs a product, and there is none yet) and prints the next steps; `nesto-staging seed`
loads the dev catalog and localities (the same seed as the local rehearsal: `NODE_ENV=development` in the one-shot
`migrate` container; it refuses a catalog that is not empty, since it would wipe it); then `nesto-staging smoke`. The
timer does nothing until that first deploy exists, so it never deploys onto the empty database on its own.

**Prompts need a terminal.** `nesto-env set` / `set-staging-auth` refuse to run without one: over `ssh` without `-t`
the remote side has no tty and the local terminal echoes every key typed. Run them in an interactive session
(`ssh nesto-home`, then `wsl -d nesto -u root`), or as one command with `ssh -t nesto-home wsl -d nesto -u root --
nesto-env set CLOUDFLARED_TOKEN`. `--stdin` reads piped input instead (scripts, specs, and a one-shot block that generates the password and sets it on
both sides). In an `ssh -t` prompt, paste with a right-click; Backspace may enter a hidden character, so if a pasted
value was edited, set it again. `nesto-restore` reads
the identity from stdin: redirect a file (`ssh nesto-home wsl -d nesto -u root -- nesto-restore check < key.txt`; a
file is never echoed), or paste it in an `ssh -t` session.

**Manual deploy:** `nesto-staging deploy <sha>` pulls `ghcr.io/assaf43/nesto-*:<sha>` **by tag**, without the checks
`nesto-pull` makes (the revision label of each image, the digest behind `:staging`). It still requires the sha to be on
`main` (unless `--allow-unmerged`). Use it for a sha you published yourself; the timer is the checked path.

`nesto-env` never prints a value. Every value it writes is in single quotes, so Compose takes it literally (the
bcrypt hash's `$` survives). **`smoke-auth`** holds the plain staging login for the smoke test only (test data, root
0600); the env file holds only its hash. `docker compose config` prints interpolated values, the tunnel token included:
the helpers never run it, and nobody should paste its output anywhere.

**Restore identity:** the staging `age` private key comes on stdin (pasted: Ctrl-D; nothing is echoed; CR LF line
ends of a file saved on Windows are dropped in tmpfs) into
`/dev/shm/nesto-restore-XXXX/identity` (tmpfs, 0400, the backup image's uid), is mounted read-only into a one-off
`backup` container and is deleted when the script ends, also on failure. The backup-reader key comes from the env
file: a staging simplification (9f keeps the reader key off the server).

**Media restore (plan Task 14):** `nesto-restore media --prefix media/public/<prefix> < <identity file>` (added during
the bring-up). `restore-media` puts objects back into the bucket their backup prefix names and skips objects that
exist, so the check is: note the sha256 of a few objects, delete them from the staging public bucket, restore that one
prefix and compare (done 2026-12-13 for `media/public/products/27/`: 3 objects back, sha256 matched, `Cache-Control`
and `Content-Type` kept). What the helper runs, by hand, inside `/opt/nesto/app`, with the identity in tmpfs as above
(`/dev/shm/<dir>/identity`, uid 1000, 0400):

```sh
set -a; . /opt/nesto/env/staging.env; set +a    # values into this shell only, never printed
export RESTORE_S3_ACCESS_KEY_ID="$S3_ACCESS_KEY_ID" RESTORE_S3_SECRET_ACCESS_KEY="$S3_SECRET_ACCESS_KEY"
IMAGE_TAG=$(cat /opt/nesto/state/current) docker compose -p nesto -f docker-compose.prod.yml \
  -f deploy/home/docker-compose.home.yml --env-file /opt/nesto/env/staging.env run --rm --no-deps -T \
  -e BACKUP_READ_ACCESS_KEY_ID -e BACKUP_READ_SECRET_ACCESS_KEY -e RESTORE_S3_ACCESS_KEY_ID \
  -e RESTORE_S3_SECRET_ACCESS_KEY -v /dev/shm/<dir>/identity:/run/identity.txt:ro backup \
  node apps/api/dist/backup/main.js restore-media --identity /run/identity.txt --prefix media/public/<key prefix>
```

Then close the shell (the values leave with it) and delete the tmpfs folder.

**After changing a value a running service reads** (`nesto-env set-staging-auth`, or `nesto-env set` of e.g.
`ALERT_EMAIL`): the file changes, the running containers do not. Recreate the service (`caddy`, `api` or `web`) on the running version:

```sh
nesto-staging apply caddy   # or api, for ALERT_EMAIL
nesto-staging smoke
```

**Updating the helpers (since 9d-2, the owner's choice):** after a successful deploy and smoke test, `nesto-pull`
installs the helpers of the sha it now runs (`nesto-lib.sh`, `nesto-pull`, `nesto-staging`, `nesto-env`,
`nesto-restore`, `nesto-keepalive`) into `/opt/nesto/bin` when they differ. All or nothing: every changed file must
pass `bash -n` and the new `nesto-pull self-test` (run with the new library next to it); otherwise nothing is
installed, the old helpers keep running, the log says `helpers NOT updated from <sha>` and one event "staging helpers
not updated: <sha>" reaches the system screen. Each replaced file is kept as `<name>.prev`; `nesto-staging status`
shows `helpers: from <sha>`. A failed deploy never touches the helpers.

**What still needs `setup-wsl.sh` by hand:** changes to `setup-wsl.sh` itself or to `nesto-pull.service` /
`nesto-pull.timer` (system settings and units are never self-applied). `setup-wsl.sh` records what it applied in
`state/setup-applied`; when a deployed sha changes one of those files the pull log warns once and
`nesto-staging status` shows `setup: setup-wsl.sh needed (deploy/home changed in <sha>)` until
`bash /opt/nesto/app/deploy/home/setup-wsl.sh` runs. The first box update to this behaviour is itself a
`setup-wsl.sh` run (the old puller does not update itself).

**The keepalive task** starts at boot and **repeats every 5 minutes** (a running instance makes the repeat a no-op).
The repeat was added after Windows Update installed a new WSL on 2026-12-12: the update stopped the WSL VM, the task
exited, and Task Scheduler does not restart a task that exits with an error, so staging stayed down until someone
started the distro. Now it comes back within 5 minutes by itself (drill: `wsl --terminate nesto` → back in 192 s).

**`systemd-binfmt` shows failed:** expected. Interop is off in `wsl.conf` (Linux cannot start Windows programs), so
that unit has nothing to register. `systemctl --failed` listing only it is fine.

**SSH shell:** the ASUS's default OpenSSH shell is cmd.exe, so `ssh nesto-home <command>` runs in cmd; start every
Linux command with `wsl -d nesto -u root --`.

**Windows password change:** the keepalive task stores the Windows user's password (it runs with no one signed in).
After a Windows or Microsoft-account password change, run `setup-windows.ps1 -ResetTaskPassword` (it re-registers the task and
Windows asks for the new password; or `schtasks /Change /TN "NESTO staging keepalive" /RP *`); otherwise staging does not come back after the next restart.

## Teardown

In an administrator PowerShell, in this order:

1. `Unregister-ScheduledTask -TaskName 'NESTO staging keepalive' -Confirm:$false`
2. `Remove-NetFirewallRule -DisplayName 'NESTO dev SSH'` (and, if SSH is no longer wanted, `Stop-Service sshd;
Set-Service sshd -StartupType Disabled`).
3. In `%ProgramData%\ssh\sshd_config`, remove the four lines under `# NESTO: key-only` at the top and remove the `#` the
   script put before other `PasswordAuthentication` / `PubkeyAuthentication` / `KbdInteractiveAuthentication` lines;
   remove the staging key's line from `%ProgramData%\ssh\administrators_authorized_keys`; `Restart-Service sshd`.
4. `wsl --unregister nesto` (deletes the distro and its disk: staging data, MinIO, the env file, all of it).
5. `%USERPROFILE%\.wslconfig`: if `.wslconfig.before-nesto` exists, put it back
   (`Move-Item -Force "$env:USERPROFILE\.wslconfig.before-nesto" "$env:USERPROFILE\.wslconfig"`), otherwise delete
   `.wslconfig`; then `wsl --shutdown`.
6. Windows Update active hours were set to 08:00-23:00; change them back in Settings if wanted.
7. Delete the tunnel in the Cloudflare dashboard.

## Accepted risk

Malware on the owner's Windows user could read the WSL disk: the impact is test data and the tunnel token. If that is
ever suspected, delete the tunnel in the Cloudflare dashboard; that ends it.
