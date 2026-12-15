#!/usr/bin/env bash
# One-time (and repeatable) setup of the WSL distro `nesto` for home staging (decision 113). Run as root inside it:
#   wsl -d nesto -u root
#   git clone https://github.com/Assaf43/hagaleryonline.git /opt/nesto/app   # first time only
#   bash /opt/nesto/app/deploy/home/setup-wsl.sh
# Idempotent: a second run changes nothing and says "0 changes". Run it again after the helpers change (it copies
# deploy/home/nesto-* from the clone it was started from into /opt/nesto/bin).
# What it does:
#   - /etc/wsl.conf: systemd on, interop off (Linux cannot start Windows programs; wsl.exe from Windows still runs
#     Linux commands), Windows PATH off, Windows drives mounted noexec (staging never needs them);
#   - unattended-upgrades for security updates only, never an automatic reboot (Windows reboots the machine);
#   - Docker Engine + Compose from Docker's apt repository (signing key fingerprint checked), log rotation in
#     /etc/docker/daemon.json, data-root /var/lib/docker (inside the 40 GB virtual disk on C:);
#   - time zone Asia/Jerusalem;
#   - /opt/nesto: app/ (the public clone), env/ (0700), state/, bin/ (the helpers, root 0755), log/ (rotated weekly
#     by /etc/logrotate.d/nesto);
#   - nesto-pull.timer (every 3 minutes) installed and enabled.
# SETUP_ROOT (tests only) prefixes every system path; then owners are left alone and modes are not compared (the
# test file system may not keep them).
set -euo pipefail

R="${SETUP_ROOT:-}"
if [[ -n "$R" ]]; then own=(); else own=(-o root -g root); fi
# same_mode <path> <mode>: true when the mode matches (always under SETUP_ROOT).
same_mode() { [[ -n "$R" || "$(stat -c '%a' "$1")" == "${2#0}" ]]; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_url="https://github.com/Assaf43/hagaleryonline.git"
docker_fpr="9DC858229FC7DD38854AE2D88D81803C0EBFCD88"
changes=0
restart_wsl=0

ok() { echo "OK   $*"; }
changed() {
  echo "SET  $*"
  changes=$((changes + 1))
}

if [[ "$(id -u)" != 0 ]]; then
  echo "setup-wsl: run as root (wsl -d nesto -u root)" >&2
  exit 1
fi
if ! grep -q 'VERSION_ID="24.04"' "$R/etc/os-release" 2>/dev/null; then
  echo "setup-wsl: expected Ubuntu 24.04 (the distro made by setup-windows.ps1)" >&2
  exit 1
fi

# put_file <path> <mode> : content on stdin; written only when it differs.
put_file() {
  local path="$1" mode="$2" tmp
  tmp="$(mktemp)"
  cat >"$tmp"
  mkdir -p "$(dirname "$path")"
  if [[ -f "$path" ]] && cmp -s "$tmp" "$path" && same_mode "$path" "$mode"; then
    rm -f "$tmp"
    ok "$path"
    return 0
  fi
  install -m "$mode" "${own[@]}" "$tmp" "$path"
  rm -f "$tmp"
  changed "$path"
  return 1
}

ensure_dir() {
  local path="$1" mode="$2"
  if [[ -d "$path" ]] && same_mode "$path" "$mode"; then
    ok "$path/"
  else
    if [[ -n "$R" ]]; then mkdir -p "$path"; else install -d -m "$mode" -o root -g root "$path"; fi
    changed "$path/"
  fi
}

ensure_packages() {
  local missing=() pkg
  for pkg in "$@"; do
    dpkg -s "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  if ((${#missing[@]} == 0)); then
    ok "packages: $*"
    return 0
  fi
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}" >/dev/null
  changed "packages installed: ${missing[*]}"
}

# 1. wsl.conf (takes effect after `wsl --terminate nesto`).
if ! put_file "$R/etc/wsl.conf" 0644 <<'EOF'; then restart_wsl=1; fi
# NESTO home staging (deploy/home/setup-wsl.sh).
[boot]
systemd=true

[interop]
enabled=false
appendWindowsPath=false

[automount]
enabled=true
options="metadata,noexec,nosuid,nodev"
EOF

# Everything below needs systemd. Right after wsl.conf turned it on, the distro still runs without it until it is
# restarted from Windows.
if [[ ! -d "$R/run/systemd/system" ]]; then
  echo "setup-wsl: systemd is not running in this distro yet (/etc/wsl.conf turns it on)." >&2
  echo "setup-wsl: in Windows run 'wsl --terminate nesto', then open the distro and run this script again." >&2
  exit 1
fi

# The compose networks are fixed: edge 172.31.240.0/24 (TRUST_PROXY) and the overlay's tunnel 172.31.241.0/24. A route
# of this distro into either (a VPN, WSL's own NAT range) would make Docker refuse them, or send traffic the wrong way;
# refuse here with the clash named. Docker's own bridges (docker0, br-*) and the default route are not clashes.
ip4_int() {
  local a b c d
  IFS=. read -r a b c d <<<"$1"
  echo $(((a << 24) | (b << 16) | (c << 8) | d))
}
# prefix_overlap <a.b.c.d/n> <a.b.c.d/n>: true when the two ranges share an address.
prefix_overlap() {
  local n1="${1#*/}" n2="${2#*/}" n s1 s2 mask
  [[ "$1" == */* ]] || n1=32
  [[ "$2" == */* ]] || n2=32
  n=$((n1 < n2 ? n1 : n2))
  mask=$(((0xFFFFFFFF << (32 - n)) & 0xFFFFFFFF))
  s1="$(ip4_int "${1%/*}")"
  s2="$(ip4_int "${2%/*}")"
  (((s1 & mask) == (s2 & mask)))
}
route_clash=0
while read -r dest _ dev _; do
  [[ "$dest" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(/[0-9]+)?$ ]] || continue
  [[ "$dev" == docker0 || "$dev" == br-* ]] && continue
  for net in 172.31.240.0/24 172.31.241.0/24; do
    if prefix_overlap "$dest" "$net"; then
      echo "setup-wsl: the route $dest (dev $dev) overlaps $net, a fixed NESTO compose network; remove that route" >&2
      echo "setup-wsl: (a VPN or another network in the distro) before running this again." >&2
      route_clash=1
    fi
  done
done < <(ip -4 -o route show 2>/dev/null | awk '{ d = ""; for (i = 1; i < NF; i++) if ($i == "dev") d = $(i + 1); print $1, "dev", d, "x" }')
if ((route_clash)); then exit 1; fi

# 2. Base packages, then unattended security updates without reboots.
if [[ ! -f "$R/var/lib/apt/periodic/nesto-updated" ]]; then
  apt-get update -qq >/dev/null
  mkdir -p "$R/var/lib/apt/periodic"
  touch "$R/var/lib/apt/periodic/nesto-updated"
  changed "apt lists updated"
fi
ensure_packages ca-certificates curl gnupg git python3 util-linux apache2-utils unattended-upgrades logrotate
put_file "$R/etc/apt/apt.conf.d/20auto-upgrades" 0644 <<'EOF' || true
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
put_file "$R/etc/apt/apt.conf.d/52nesto-unattended-upgrades" 0644 <<'EOF' || true
// NESTO home staging: security updates only; never reboot inside WSL (Windows Update reboots the computer).
Unattended-Upgrade::Allowed-Origins {
        "${distro_id}:${distro_codename}-security";
};
Unattended-Upgrade::Origins-Pattern {
        "origin=Ubuntu,archive=${distro_codename}-security";
};
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF

# 3. Docker Engine + Compose from Docker's repository; the key must have Docker's published fingerprint.
key="$R/etc/apt/keyrings/docker.asc"
# has_docker_fpr <file>: the key's fingerprints are read into a variable first (no `| grep -q` under pipefail).
has_docker_fpr() {
  local fprs
  fprs="$(gpg --show-keys --with-colons "$1" 2>/dev/null || true)"
  grep -q "^fpr:*$docker_fpr:" <<<"$fprs"
}
if [[ ! -f "$key" ]]; then
  mkdir -p "$(dirname "$key")"
  tmp_key="$(mktemp)"
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o "$tmp_key"
  if ! has_docker_fpr "$tmp_key"; then
    rm -f "$tmp_key"
    echo "setup-wsl: Docker's signing key does not have the fingerprint $docker_fpr; stopped" >&2
    exit 1
  fi
  install -m 0644 "${own[@]}" "$tmp_key" "$key"
  rm -f "$tmp_key"
  changed "$key (fingerprint $docker_fpr)"
else
  if ! has_docker_fpr "$key"; then
    echo "setup-wsl: $key does not have the fingerprint $docker_fpr; delete it and run again" >&2
    exit 1
  fi
  ok "$key"
fi
arch="$(dpkg --print-architecture)"
if ! put_file "$R/etc/apt/sources.list.d/docker.sources" 0644 <<EOF; then apt-get update -qq >/dev/null; fi
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $arch
Signed-By: /etc/apt/keyrings/docker.asc
EOF
ensure_packages docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

docker_restart=0
put_file "$R/etc/docker/daemon.json" 0644 <<'EOF' || docker_restart=1
{
  "data-root": "/var/lib/docker",
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "live-restore": true
}
EOF
if ! systemctl is-enabled docker >/dev/null 2>&1; then
  systemctl enable docker >/dev/null 2>&1
  changed "docker enabled"
else
  ok "docker enabled"
fi
if ((docker_restart)); then systemctl restart docker; fi

# The overlay resets caddy's ports with `!reset`, which needs Compose 2.24 or later.
compose_version="$(docker compose version --short 2>/dev/null || true)"
if [[ ! "$compose_version" =~ ^v?([0-9]+)\.([0-9]+) ]] ||
  ((BASH_REMATCH[1] < 2 || (BASH_REMATCH[1] == 2 && BASH_REMATCH[2] < 24))); then
  echo "setup-wsl: Docker Compose ${compose_version:-?} is older than 2.24 (ports: !reset); stopped" >&2
  exit 1
fi
ok "docker compose $compose_version"

# 4. Time zone.
if [[ "$(readlink "$R/etc/localtime" 2>/dev/null || true)" == /usr/share/zoneinfo/Asia/Jerusalem ]]; then
  ok "time zone Asia/Jerusalem"
else
  ln -sfn /usr/share/zoneinfo/Asia/Jerusalem "$R/etc/localtime"
  printf 'Asia/Jerusalem\n' >"$R/etc/timezone"
  changed "time zone Asia/Jerusalem"
fi

# 5. /opt/nesto.
n="$R/opt/nesto"
ensure_dir "$n" 0755
ensure_dir "$n/env" 0700
ensure_dir "$n/state" 0700
ensure_dir "$n/bin" 0755
ensure_dir "$n/log" 0750
if [[ -d "$n/app/.git" ]]; then
  ok "$n/app (clone)"
else
  git clone --quiet "$repo_url" "$n/app"
  changed "$n/app cloned"
fi
for f in nesto-lib.sh nesto-pull nesto-staging nesto-env nesto-restore nesto-keepalive; do
  if [[ "$f" == *.sh ]]; then mode=0644; else mode=0755; fi
  put_file "$n/bin/$f" "$mode" <"$here/$f" || true
done
for f in nesto-staging nesto-env nesto-restore; do
  if [[ "$(readlink "$R/usr/local/sbin/$f" 2>/dev/null || true)" == /opt/nesto/bin/$f ]]; then
    ok "/usr/local/sbin/$f"
  else
    mkdir -p "$R/usr/local/sbin"
    ln -sfn "/opt/nesto/bin/$f" "$R/usr/local/sbin/$f"
    changed "/usr/local/sbin/$f"
  fi
done

put_file "$R/etc/logrotate.d/nesto" 0644 <<'EOF' || true
# NESTO home staging (deploy/home/setup-wsl.sh): the helpers append one line at a time, so no copytruncate.
/opt/nesto/log/*.log {
    weekly
    maxsize 20M
    rotate 8
    compress
    delaycompress
    missingok
    notifempty
    create 0640 root root
}
EOF

# 6. The puller.
units=0
put_file "$R/etc/systemd/system/nesto-pull.service" 0644 <"$here/nesto-pull.service" || units=1
put_file "$R/etc/systemd/system/nesto-pull.timer" 0644 <"$here/nesto-pull.timer" || units=1
if ((units)); then systemctl daemon-reload; fi
if systemctl is-enabled nesto-pull.timer >/dev/null 2>&1; then
  ok "nesto-pull.timer enabled"
else
  systemctl enable --now nesto-pull.timer >/dev/null 2>&1
  changed "nesto-pull.timer enabled"
fi

# 7. What this run applied, so nesto-pull and `nesto-staging status` can tell when deploy/home changed something only
# this script applies (same value as nesto_setup_hash in nesto-lib.sh; scripts/home-kit.spec.mjs checks they agree).
setup_hash="$(for f in setup-wsl.sh nesto-pull.service nesto-pull.timer; do
  printf '%s %s\n' "$f" "$(sha256sum <"$here/$f" | cut -d ' ' -f 1)"
done | sha256sum | cut -d ' ' -f 1)"
printf '%s\n' "$setup_hash" | put_file "$n/state/setup-applied" 0600 || true
rm -f "$n/state/setup-needed"

echo "setup-wsl: $changes changes"
if ((restart_wsl)); then
  echo "setup-wsl: /etc/wsl.conf changed: in Windows run 'wsl --terminate nesto', then start the distro again."
fi
