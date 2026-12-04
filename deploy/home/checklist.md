# Home staging bring-up checklist (decision 113)

Tick each line. "Expect" is what a good result prints. Nothing here forwards a router port, touches Plex or uses a
drive other than C:. Secrets (tunnel token, staging password, `age` private key) are typed only into the prompts of
the tools below, never into a chat or a file. Those prompts need a terminal: use an interactive session
(`ssh nesto-home`, then `wsl -d nesto -u root`), or `ssh -t nesto-home wsl -d nesto -u root -- <command>` for a single
command. Without `-t` the tools refuse (your own terminal would echo what you type).

## Before: Plex

- [ ] Plex plays a file on the TV / phone. Write down the C: free space: `Get-PSDrive C` -> `Free`.

## Windows (owner, administrator PowerShell)

- [ ] `powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -AuthorizedKey '<the nesto_staging_admin .pub line>'`
  - When it asks for the dev computer's LAN address, type it (it is not stored anywhere but the firewall rule).
  - When Windows asks for the password of your Windows user (keepalive task), type it there.
  - When Ubuntu asks for a Linux user name and password (first install only), choose any.
  - Expect: only `OK` / `SET` / `INFO` lines and "Windows side done". Any `FIX` line says what to do; then run it
    again. An `INFO` line about sparse is fine (recent WSL refuses `--set-sparse`; never use `--allow-unsafe`).
- [ ] Run it a second time. Expect: every line `OK` (it still asks for the address: press Enter), except
      "keepalive task started" when the task was not running. A re-run does not stop the distro once the disk is
      capped at 40 GB; when it has to stop it, it starts the keepalive task again at the end.
- [ ] `wsl --list --verbose` -> `nesto  Stopped|Running  2`.
- [ ] `Get-Content $env:USERPROFILE\.wslconfig` -> `memory=6GB`, `processors=4`, `swap=2GB`, `networkingMode=NAT`,
      `localhostForwarding=false`, `sparseVhd=true`.
- [ ] `Get-ScheduledTask 'NESTO staging keepalive' | Select-Object -Expand Principal` -> your user, `LogonType Password`.
- [ ] `Get-NetFirewallRule -DisplayName 'NESTO dev SSH' | Get-NetFirewallAddressFilter` -> one `RemoteAddress`, and
      `Get-NetFirewallRule -Name OpenSSH-Server-In-TCP` -> `Enabled False`.
- [ ] From the dev computer: `ssh nesto-home` signs in with the key, and a password login is refused.
- [ ] `Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 80,443` -> nothing.
- [ ] Plex still plays a file.

## WSL (`ssh nesto-home`, then `wsl -d nesto -u root`)

- [ ] First time only: `git clone https://github.com/Assaf43/hagaleryonline.git /opt/nesto/app`
- [ ] First bring-up only (the kit is not on `main` until the 9c-2 merge):
      `git -C /opt/nesto/app fetch origin phase-9c2-staging-home` and
      `git -C /opt/nesto/app checkout --detach FETCH_HEAD`. After the merge, setup-wsl.sh is run from `main`'s clone.
- [ ] `bash /opt/nesto/app/deploy/home/setup-wsl.sh` -> `setup-wsl: N changes`. If it says wsl.conf changed: in
      Windows `wsl --terminate nesto`, then sign in to the distro again. If it names a route that overlaps
      172.31.240.0/24 or 172.31.241.0/24 (a VPN in the distro), remove that route first.
- [ ] Run it again -> `setup-wsl: 0 changes`. (Right after wsl.conf changed it stops with "systemd is not running in
      this distro yet": `wsl --terminate nesto` in Windows, then run it again.)
- [ ] After setup-wsl.sh, and after every `wsl --terminate nesto` / `wsl --shutdown` (they stop the keepalive too):
      In Windows: `Start-ScheduledTask -TaskName 'NESTO staging keepalive'`, then
      `(Get-ScheduledTask 'NESTO staging keepalive').State` -> `Running`.
- [ ] `cat /etc/wsl.conf` -> `[interop]` with `enabled=false` and `appendWindowsPath=false` (Linux cannot start Windows
      programs; `wsl -d nesto ...` from Windows and the keepalive task still work).
- [ ] `logrotate -d /etc/logrotate.d/nesto 2>&1 | grep -i error` -> nothing.
- [ ] `systemctl is-active docker` -> `active`; `docker compose version` -> 2.24 or later.
- [ ] `docker info --format '{{.DockerRootDir}}'` -> `/var/lib/docker`.
- [ ] `timedatectl show -p Timezone` -> `Timezone=Asia/Jerusalem`.
- [ ] `free -g` -> total at most 6; `df -h /` -> the 40 GB disk.
- [ ] `systemctl list-timers nesto-pull.timer` -> next run within 3 minutes.
- [ ] `ls -ld /opt/nesto/env` -> `drwx------ root root`.

## Env file

- [ ] `nesto-env init staging` -> "wrote /opt/nesto/env/staging.env (0600)" and "wrote the staging root in
      /opt/nesto/env/caddy-ca".
- [ ] `stat -c '%a %U' /opt/nesto/env/caddy-ca/root.key /opt/nesto/env/caddy-ca/root.crt` -> `600 root`, `644 root`;
      `openssl x509 -noout -subject -ext basicConstraints -in /opt/nesto/env/caddy-ca/root.crt` -> the subject
      "NESTO staging internal root" and `CA:TRUE`.
- [ ] `nesto-env set CLOUDFLARED_TOKEN` (the owner pastes the token; nothing is shown) -> "CLOUDFLARED_TOKEN updated".
      "no terminal: run it with ssh -t" means the session has no tty: sign in again with `ssh -t` (or interactively).
- [ ] `nesto-env set BACKUP_AGE_RECIPIENT` (the STAGING age public key, `age1...`).
- [ ] `nesto-env set-staging-auth` (user name, password twice).
- [ ] `stat -c '%a %U' /opt/nesto/env/staging.env /opt/nesto/env/smoke-auth` -> `600 root` twice.
- [ ] `nesto-env check` -> "check-env.mjs skipped: no nesto-app image yet" and `nesto-env check: ok` (deploy.sh runs
      that part on the first deploy; the check after the first deploy below runs it too).

## First deploy

- [ ] In the Cloudflare dashboard, each tunnel hostname -> `https://caddy:443`, Origin Server Name = the host,
      CA Pool = `/etc/nesto-ca/root.crt`, No TLS Verify off (the root exists already, so this comes before the
      first deploy).
- [ ] `nesto-staging deploy <sha> --allow-unmerged --first` (the 9c-2 branch only) -> "smoke test skipped" and
      "next: nesto-staging seed, then nesto-staging smoke". Without `--first` the smoke test fails on the empty
      database (no product) and there is nothing to roll back to; the timer does nothing until this first deploy.
- [ ] `nesto-staging seed` -> waits about 65 s (the API catalog cache), then "seed: done (catalog and localities)".
- [ ] `nesto-staging smoke` -> "smoke: ok".
- [ ] `nesto-env check` -> `nesto-env check: ok`.
- [ ] `docker inspect -f '{{.Config.User}}' nesto-cloudflared-1` -> not `0` / `root` (the image's own user), and
      `docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' nesto-cloudflared-1` -> `/etc/nesto-ca/root.crt` only.
- [ ] `docker logs nesto-cloudflared-1 2>&1 | grep -iE 'x509|ca pool|caPool'` -> nothing (cloudflared's image has no
      shell, so the logs are the check).
- [ ] `nesto-staging status` -> every service `healthy` / `running`, puller `active`.
- [ ] `IMAGE_TAG=$(cat /opt/nesto/state/current) docker compose -p nesto -f docker-compose.prod.yml -f deploy/home/docker-compose.home.yml --env-file /opt/nesto/env/staging.env port caddy 443`
      (in `/opt/nesto/app`) -> nothing.
- [ ] From another device on the home network: `http://<home computer>/` and `https://<home computer>/` fail.
- [ ] `https://staging.hagaleryonline.co.il/` asks for the staging login, then shows the store.

## Remote rollback (Staging pin)

- [ ] `main`'s CI run has finished (a run still in progress can move `:staging` forward over the pin).
- [ ] Run the `Staging pin` workflow with the full 40-character sha -> the run finishes green, not "cancelled" (a
      pending pin is cancelled without notice when a merge's pointer move queues behind it; run it again).
- [ ] `nesto-staging status` -> the pinned sha is current within about 5 minutes.

## After every change on this computer, and after the reboot drill

- [ ] Plex plays a file.
- [ ] Task Manager: memory left for Windows and Plex; C: free space compared with the "Before" value.
- [ ] After a Windows restart, without signing in: the staging site answers within 5 minutes.
- [ ] After any `wsl --terminate nesto` / `wsl --shutdown`:
      In Windows: `Start-ScheduledTask -TaskName 'NESTO staging keepalive'`, then
      `(Get-ScheduledTask 'NESTO staging keepalive').State` -> `Running`.
- [ ] After a Windows or Microsoft-account password change: run `setup-windows.ps1 -ResetTaskPassword` (or `schtasks /Change /TN "NESTO staging keepalive" /RP *`; the keepalive task stores
      the password).
