# Home staging bring-up checklist (decision 113)

Tick each line. "Expect" is what a good result prints. Nothing here forwards a router port, touches Plex or uses a
drive other than C:. Secrets (tunnel token, staging password, `age` private key) are typed only into the prompts of
the tools below, never into a chat or a file. Those prompts need a terminal: use an interactive session
(`ssh nesto-home`, then `wsl -d nesto -u root`), or `ssh -t nesto-home wsl -d nesto -u root -- <command>` for a single
command. Without `-t` the tools refuse (your own terminal would echo what you type).

## Before: Plex

- [x] Plex plays a file on the TV / phone. Write down the C: free space: `Get-PSDrive C` -> `Free`.
      Done 2026-12-13: Plex plays (owner); the C: free space was not written into the bring-up log.

## Windows (owner, administrator PowerShell)

- [x] `powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -AuthorizedKey '<the nesto_staging_admin .pub line>'`
  - When it asks for the dev computer's LAN address, type it (it is not stored anywhere but the firewall rule).
  - When Windows asks for the password of your Windows user (keepalive task), type it there.
  - When Ubuntu asks for a Linux user name and password (first install only), choose any.
  - Expect: only `OK` / `SET` / `INFO` lines and "Windows side done". Any `FIX` line says what to do; then run it
    again. An `INFO` line about sparse is fine (recent WSL refuses `--set-sparse`; never use `--allow-unsafe`).
    Done 2026-12-12: run by the owner; re-run on 2026-12-12 for the 5-minute keepalive repeat (57c1577).
- [x] Run it a second time. Expect: every line `OK` (it still asks for the address: press Enter), except
      "keepalive task started" when the task was not running. A re-run does not stop the distro once the disk is
      capped at 40 GB; when it has to stop it, it starts the keepalive task again at the end.
      Done 2026-12-12: OK.
- [x] `wsl --list --verbose` -> `nesto  Stopped|Running  2`.
      Done 2026-12-12: OK.
- [x] `Get-Content $env:USERPROFILE\.wslconfig` -> `memory=6GB`, `processors=4`, `swap=2GB`, `networkingMode=NAT`,
      `localhostForwarding=false`, `sparseVhd=true`.
      Done 2026-12-12: OK.
- [x] `Get-ScheduledTask 'NESTO staging keepalive' | Select-Object -Expand Principal` -> your user, `LogonType Password`.
      Done 2026-12-12: OK, task Running.
- [x] `Get-NetFirewallRule -DisplayName 'NESTO dev SSH' | Get-NetFirewallAddressFilter` -> one `RemoteAddress`, and
      `Get-NetFirewallRule -Name OpenSSH-Server-In-TCP` -> `Enabled False`.
      Done 2026-12-12: OK.
- [x] From the dev computer: `ssh nesto-home` signs in with the key, and a password login is refused.
      Done 2026-12-12: alias `nesto-home` signs in with the key; a password login is refused.
- [x] `Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 80,443` -> nothing.
- [x] Plex still plays a file.
      Done 2026-12-13: Plex plays after the reboot drill and sign-in (owner).
      Done 2026-12-13: nothing (checked again after the reboot drill).

## WSL (`ssh nesto-home`, then `wsl -d nesto -u root`)

- [x] First time only: `git clone https://github.com/Assaf43/hagaleryonline.git /opt/nesto/app`
- [x] First bring-up only (the kit is not on `main` until the 9c-2 merge):
      `git -C /opt/nesto/app fetch origin phase-9c2-staging-home` and
      `git -C /opt/nesto/app checkout --detach FETCH_HEAD`. After the merge, setup-wsl.sh is run from `main`'s clone.
- [x] `bash /opt/nesto/app/deploy/home/setup-wsl.sh` -> `setup-wsl: N changes`. If it says wsl.conf changed: in
      Windows `wsl --terminate nesto`, then sign in to the distro again. If it names a route that overlaps
      172.31.240.0/24 or 172.31.241.0/24 (a VPN in the distro), remove that route first.
      Done 2026-12-12: OK (run again on 2026-12-13 for `nesto-restore media`: 1 change).
- [x] Run it again -> `setup-wsl: 0 changes`. (Right after wsl.conf changed it stops with "systemd is not running in
      this distro yet": `wsl --terminate nesto` in Windows, then run it again.)
      Done 2026-12-12: `setup-wsl: 0 changes`.
- [x] After setup-wsl.sh, and after every `wsl --terminate nesto` / `wsl --shutdown` (they stop the keepalive too):
      In Windows: `Start-ScheduledTask -TaskName 'NESTO staging keepalive'`, then
      `(Get-ScheduledTask 'NESTO staging keepalive').State` -> `Running`. Since 57c1577 the task also repeats every
      5 minutes, so staging comes back by itself; starting it by hand only saves the wait.
      Done 2026-12-12: `wsl --terminate nesto` at 14:06:57 -> 502 -> 200 again after 192 s, by the 5-minute trigger alone.
- [x] `cat /etc/wsl.conf` -> `[interop]` with `enabled=false` and `appendWindowsPath=false` (Linux cannot start Windows
      programs; `wsl -d nesto ...` from Windows and the keepalive task still work).
      Done 2026-12-12: OK. `systemctl --failed` lists `systemd-binfmt`: expected with interop off.
- [x] `logrotate -d /etc/logrotate.d/nesto 2>&1 | grep -i error` -> nothing.
- [x] `systemctl is-active docker` -> `active`; `docker compose version` -> 2.24 or later.
- [x] `docker info --format '{{.DockerRootDir}}'` -> `/var/lib/docker`.
- [x] `timedatectl show -p Timezone` -> `Timezone=Asia/Jerusalem`.
- [x] `free -g` -> total at most 6; `df -h /` -> the 40 GB disk.
- [x] `systemctl list-timers nesto-pull.timer` -> next run within 3 minutes.
- [x] `ls -ld /opt/nesto/env` -> `drwx------ root root`.
      Done 2026-12-12: every WSL check above passed.

## Env file

- [x] `nesto-env init staging` -> "wrote /opt/nesto/env/staging.env (0600)" and "wrote the staging root in
      /opt/nesto/env/caddy-ca".
      Done 2026-12-12: OK.
- [x] `stat -c '%a %U' /opt/nesto/env/caddy-ca/root.key /opt/nesto/env/caddy-ca/root.crt` -> `600 root`, `644 root`;
      `openssl x509 -noout -subject -ext basicConstraints -in /opt/nesto/env/caddy-ca/root.crt` -> the subject
      "NESTO staging internal root" and `CA:TRUE`.
      Done 2026-12-12: OK (root CA checked).
- [x] `nesto-env set CLOUDFLARED_TOKEN` (the owner pastes the token; nothing is shown) -> "CLOUDFLARED_TOKEN updated".
      "no terminal: run it with ssh -t" means the session has no tty: sign in again with `ssh -t` (or interactively).
      Done 2026-12-12: set by the owner (shape checked, never shown).
- [x] `nesto-env set BACKUP_AGE_RECIPIENT` (the STAGING age public key, `age1...`).
      Done 2026-12-12: the staging-only public key, set by the owner.
- [x] `nesto-env set-staging-auth` (user name, password twice).
      Done 2026-12-13: set again with `--stdin` from a one-shot DELL block that generates the password and writes the DELL auth file too (the owner's saved copy did not match); caddy recreated by hand.
- [ ] `nesto-staging apply caddy` after `set-staging-auth` (and `apply api` after changing `ALERT_EMAIL`), then `nesto-staging smoke` (9d-1).
- [x] `stat -c '%a %U' /opt/nesto/env/staging.env /opt/nesto/env/smoke-auth` -> `600 root` twice.
      Done 2026-12-12: OK.
- [x] `nesto-env check` -> "check-env.mjs skipped: no nesto-app image yet" and `nesto-env check: ok` (deploy.sh runs
      that part on the first deploy; the check after the first deploy below runs it too).
      Done 2026-12-12: OK.

## First deploy

- [x] In the Cloudflare dashboard, each tunnel hostname -> `https://caddy:443`, Origin Server Name = the host,
      CA Pool = `/etc/nesto-ca/root.crt`, No TLS Verify off (the root exists already, so this comes before the
      first deploy).
      Done 2026-12-12: both routes added by the owner.
- [x] `nesto-staging deploy <sha> --allow-unmerged --first` (the 9c-2 branch only) -> "smoke test skipped" and
      "next: nesto-staging seed, then nesto-staging smoke". Without `--first` the smoke test fails on the empty
      database (no product) and there is nothing to roll back to; the timer does nothing until this first deploy.
      Done 2026-12-12: `b2cbb63` deployed with `--first`.
- [x] `nesto-staging seed` -> waits about 65 s (the API catalog cache), then "seed: done (catalog and localities)".
      Done 2026-12-12: 27 products and the localities; `seal-order-tokens` -> 0.
- [x] `nesto-staging smoke` -> "smoke: ok".
      Done 2026-12-12: `smoke: ok` (after fix 7a6843b: `--resolve` had been given the path instead of the host).
- [x] `nesto-env check` -> `nesto-env check: ok`.
      Done 2026-12-12: OK.
- [ ] `docker inspect -f '{{.Config.User}}' nesto-cloudflared-1` -> not `0` / `root` (the image's own user), and
      `docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' nesto-cloudflared-1` -> `/etc/nesto-ca/root.crt` only.
- [ ] `docker logs nesto-cloudflared-1 2>&1 | grep -iE 'x509|ca pool|caPool'` -> nothing (cloudflared's image has no
      shell, so the logs are the check).
- [ ] `nesto-staging status` -> every service `healthy` / `running`, puller `active`.
- [ ] `IMAGE_TAG=$(cat /opt/nesto/state/current) docker compose -p nesto -f docker-compose.prod.yml -f deploy/home/docker-compose.home.yml --env-file /opt/nesto/env/staging.env port caddy 443`
      (in `/opt/nesto/app`) -> nothing.
      <!-- TODO: the four checks above are not in the bring-up log; tick them with their result or run them. -->
- [x] From another device on the home network: `http://<home computer>/` and `https://<home computer>/` fail.
      Done 2026-12-13: from the DELL, https / http / :8443 to the ASUS time out (curl 28); the owner confirms no router port forwarding.
- [x] `https://staging.hagaleryonline.co.il/` asks for the staging login, then shows the store.
      Done 2026-12-12: OK (zone active ~13:00); 401 without the login on both hosts, `/api/health` and `/robots.txt` 200.

## Remote rollback (Staging pin)

- [x] `main`'s CI run has finished (a run still in progress can move `:staging` forward over the pin).
- [x] Run the `Staging pin` workflow with the full 40-character sha -> the run finishes green, not "cancelled" (a
      pending pin is cancelled without notice when a merge's pointer move queues behind it; run it again).
- [x] `nesto-staging status` -> the pinned sha is current within about 5 minutes.
      Done 2026-12-13 (drill 3): pin to the previous sha green 19:30:15, live 19:31:39; pin back to the merge green
      19:32:19, live 19:35:05; then `nesto-staging rollback` (smoke ok) and `nesto-staging deploy <merge sha>` back.

## After every change on this computer, and after the reboot drill

- [x] Plex plays a file.
      Done 2026-12-13: after the reboot drill (owner).
- [ ] Task Manager: memory left for Windows and Plex; C: free space compared with the "Before" value.
- [x] After a Windows restart, without signing in: the staging site answers within 5 minutes.
      Done 2026-12-13: reboot drill: boot 20:13:32, nobody signed in, 200 through Cloudflare at 20:15:04 (~1.5 min); `nesto-pull.timer` and docker active, smoke ok, nothing on 80 / 443.
- [x] After any `wsl --terminate nesto` / `wsl --shutdown`:
      In Windows: `Start-ScheduledTask -TaskName 'NESTO staging keepalive'`, then
      `(Get-ScheduledTask 'NESTO staging keepalive').State` -> `Running` (or wait: the task repeats every 5 minutes).
      Done 2026-12-12: back in 192 s by the repeat alone.
- [ ] After a Windows or Microsoft-account password change: run `setup-windows.ps1 -ResetTaskPassword` (or `schtasks /Change /TN "NESTO staging keepalive" /RP *`; the keepalive task stores
      the password).

## Bring-up results (9c-2)

- [x] Cloudflare settings (guide `cloudflare-settings.md`) by the owner. Done 2026-12-12; on 2026-12-13 `/robots.txt` was
      added to cache rule 1 (bypass): Cloudflare had cached it for hours (`cf-cache-status: HIT`), so the robots monitor
      stayed up through a tunnel outage. Now `DYNAMIC`.
- [x] Checks through Cloudflare. Done 2026-12-13: `check-security-headers.mjs --require-enforce --auth-file` passes
      (12 storefront paths, `/api/health`, `/api/products`); HTML and `/api/*` `DYNAMIC`; `/media` and `/static-media`
      `MISS` then `HIT`; no injected `cdn-cgi` / `email-decode` / Rocket Loader; admin CSP + `DENY`.
- [x] Two real IPs (`TRUST_PROXY`). Done 2026-12-13: the DELL got 429 after 10 lookups; the owner's phone on mobile data
      reached Caddy with a different client IP; neither internal nor Cloudflare.
- [x] The owner's staging Super Admin and admin checks. Done 2026-12-13: system screen (DB up, disk = the 40 GB disk,
      version, backups), photo upload (6 derived files public, original only private, `/media/originals/...` 404), sandbox
      order paid with a mock invoice and the `order_paid` e-mail in `notification_log`; 390 + 1280, light + dark.
- [x] Backups and restore. Done 2026-12-13: nightly db + media `הצליח`; `nesto-restore check` and `nesto-restore drill`
      passed (smoke ok on `nesto_restored`, back on `nesto`, dropped); `nesto-restore media --prefix
media/public/products/27/` put back 3 deleted objects, sha256 matched.
- [x] Failure paths. Done 2026-12-13: a db backup with a wrong key failed and alerted; a failed row 8 days old did not.
- [x] UptimeRobot (owner): `/api/health` and `/robots.txt` every 5 minutes. Done 2026-12-13: api stopped -> DOWN mail,
      started -> UP mail; cloudflared stopped -> 530, back after the start.
- [x] `ALERT_EMAIL` set by the owner. Done 2026-12-13: a test error -> a `system_alert` row in `notification_log` (mock
      provider: no real e-mail until 9f).
- [x] Drill 1: a merge to `main` reaches staging by itself. Done 2026-12-13: PR #36 merge, main CI green (publish +
      staging) 19:24:34Z, `nesto-pull` deployed it and the smoke test passed at 19:28:42Z (~4 minutes).
- [x] Drill 2: a broken build never replaces the running one. Done 2026-12-13: (a) a branch whose `check` fails
      published nothing (no `nesto-*:<sha>` in GHCR); (b) an `api` that exits at start, deployed with
      `--allow-unmerged`: the health gate failed, back on the previous tag by itself, the sha recorded as failed; a
      curl loop through Cloudflare saw 18 x 200 and 2 x 502 (~15 s while the broken api replaced the old one —
      accepted on staging by the owner; a pre-start check / zero-downtime swap is 9f); (c) after the merge, the pin
      workflow run with the scratch sha failed at "Refuse a sha that is not on main".
- [x] Drill 3: rollback with `Staging pin` and `nesto-staging rollback` (section above). Done 2026-12-13.

## 9d-1 (after PR #39)

- [x] Helpers updated on the box: `bash /opt/nesto/app/deploy/home/setup-wsl.sh`. Done 2026-12-14: 3 changes
      (`nesto-lib.sh`, `nesto-pull`, `nesto-staging`), nothing else touched.
- [x] `staging-verify` on a real merge. Done 2026-12-14: PR #38 merge `a365d50`, staging served it ~1.5 minutes after
      the `staging` job; the `8602da0` run before it stopped with the "main moved on" notice.
- [x] Failed-deploy report reaches the system screen. Done 2026-12-14: `nesto_report_deploy_failure drill9d1test0 deploy` -> an `error_events` row with source `staging_deploy` (admin "פריסה לסביבת הבדיקות") and a
      `system_alert` row in `notification_log` 3 s later (mock provider).
- [x] Accessibility statement on staging. Done 2026-12-14: `/info/accessibility` (interim text, coordinator fallback),
      footer link "הצהרת נגישות", admin "פרטי האתר" coordinator fields.
- [x] `staging-verify` failure e-mail: the puller paused before a merge -> the run fails after 15 minutes naming the
      pause, GitHub e-mails the owner; then `nesto-staging resume`. Done 2026-12-14 (PR #40 merge `a29d5a3`): the run
      failed at 13:12Z in 15m22s with the message naming the pause, the owner got the GitHub e-mail at 15:12 Israel
      time; `nesto-staging resume`, staging caught up within ~2 minutes.

## 9d-2 (after the 9d-2 PR)

- [ ] `bash /opt/nesto/app/deploy/home/setup-wsl.sh` once (owner OK first): installs the self-updating puller and
      writes `state/setup-applied`; `nesto-staging status` then shows no `setup:` line.
- [ ] The next merge that changes a helper: the pull log says `helpers updated from <sha>`, `nesto-staging status`
      shows `helpers: from <sha>`.
