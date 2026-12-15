# shellcheck shell=bash
# Shared by nesto-pull, nesto-staging, nesto-env and nesto-restore (home staging, decision 113). Sourced, never run.
# Installed next to them in /opt/nesto/bin by setup-wsl.sh. No `set -x` anywhere: nothing here may print a value of
# the env file, the tunnel token, the staging password or a registry token.
#
# NESTO_ROOT (default /opt/nesto) is the only switch; the specs point it at a temporary folder.

NESTO_ROOT="${NESTO_ROOT:-/opt/nesto}"
NESTO_APP="$NESTO_ROOT/app"
NESTO_ENV_FILE="$NESTO_ROOT/env/staging.env"
NESTO_SMOKE_AUTH="$NESTO_ROOT/env/smoke-auth"
# The staging root Caddy signs its internal certificates with (nesto-env init / init-ca): root.key is mounted only into
# caddy, root.crt into cloudflared and used here by the smoke test.
NESTO_CA_DIR="$NESTO_ROOT/env/caddy-ca"
NESTO_STATE="$NESTO_ROOT/state"
NESTO_LOG_DIR="$NESTO_ROOT/log"
NESTO_LOG="$NESTO_LOG_DIR/pull.log"
# The installed helpers (setup-wsl.sh copies them here; nesto-pull updates them after a deploy, nesto_self_update).
NESTO_BIN="$NESTO_ROOT/bin"
NESTO_HELPERS=(nesto-lib.sh nesto-pull nesto-staging nesto-env nesto-restore nesto-keepalive)
# What only setup-wsl.sh may apply (systemd units, system settings): never self-applied, see nesto_setup_hash.
NESTO_SETUP_FILES=(setup-wsl.sh nesto-pull.service nesto-pull.timer)
# Read by nesto-pull and nesto-staging, which source this file (shellcheck checks this file on its own).
# shellcheck disable=SC2034
NESTO_REGISTRY="ghcr.io"
# shellcheck disable=SC2034
NESTO_IMAGE_OWNER="assaf43"
NESTO_IMAGES=(nesto-app nesto-caddy nesto-backup)
NESTO_SITE_HOST="staging.hagaleryonline.co.il"
NESTO_ADMIN_HOST="admin-staging.hagaleryonline.co.il"
NESTO_COMPOSE_ARGS="-p nesto -f docker-compose.prod.yml -f deploy/home/docker-compose.home.yml --env-file $NESTO_ENV_FILE"
# Image sets kept besides current and previous (each set is about 2.6 GB of the 40 GB disk).
NESTO_KEEP_RECENT=3

# One line to stderr and the log file (UTC time). Callers pass names, shas and digests only, never a value.
nesto_log() {
  local line
  line="$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"
  printf '%s\n' "$line" >&2
  if [[ -d "$NESTO_LOG_DIR" ]]; then printf '%s\n' "$line" >>"$NESTO_LOG"; fi
}

nesto_is_sha() { [[ "${1:-}" =~ ^[0-9a-f]{40}$ ]]; }
nesto_is_digest() { [[ "${1:-}" =~ ^sha256:[0-9a-f]{64}$ ]]; }

nesto_state_get() { cat "$NESTO_STATE/$1" 2>/dev/null || true; }
nesto_state_put() { printf '%s\n' "$2" >"$NESTO_STATE/.$1.tmp" && mv -f "$NESTO_STATE/.$1.tmp" "$NESTO_STATE/$1"; }

# nesto_log_once <key> <message>: logs the message only when the last notice logged this way had another key
# (state/last-notice), so a condition the timer meets every 3 minutes is logged once until something changes.
nesto_log_once() {
  if [[ "$(nesto_state_get last-notice)" != "$1" ]]; then
    nesto_log "$2"
    nesto_state_put last-notice "$1"
  fi
}

# Shas whose deploy or smoke test failed (state/failed-shas): nesto-staging rollback refuses them without --force.
nesto_mark_failed() {
  if ! grep -qxF "$1" "$NESTO_STATE/failed-shas" 2>/dev/null; then printf '%s\n' "$1" >>"$NESTO_STATE/failed-shas"; fi
}
nesto_is_failed() { grep -qxF "$1" "$NESTO_STATE/failed-shas" 2>/dev/null; }

# The pull lock (state/.pull.lock), shared by the timer and the manual commands: a second run waits for the first
# (up to NESTO_LOCK_WAIT seconds, default 30 minutes), then gives up. The kernel drops it when the process ends.
# Every deploy.sh / rollback.sh on this computer runs under this lock, so once it is held a leftover deploy lock
# (state/.lock, a mkdir lock that survives a hard stop such as `wsl --shutdown` mid-deploy) is stale: remove it, or
# every later deploy.sh would refuse and every new digest would be recorded as failed.
nesto_lock() {
  mkdir -p "$NESTO_STATE" "$NESTO_LOG_DIR"
  exec 9>"$NESTO_STATE/.pull.lock"
  if ! flock -w "${NESTO_LOCK_WAIT:-1800}" 9; then
    nesto_log "another nesto-pull / nesto-staging run still holds the lock; giving up"
    exit 1
  fi
  if rmdir "$NESTO_STATE/.lock" 2>/dev/null; then
    nesto_log "removed a stale deploy lock (state/.lock) left by an interrupted deploy"
  fi
}

# docker compose for the staging project at an image tag, from the checked-out app.
nesto_dc() {
  local tag="$1"
  shift
  # shellcheck disable=SC2086
  (cd "$NESTO_APP" && IMAGE_TAG="$tag" docker compose $NESTO_COMPOSE_ARGS "$@")
}

# The deploy / rollback scripts of the checked-out app, with the home settings.
nesto_deploy_env() {
  (
    cd "$NESTO_APP" &&
      DEPLOY_COMPOSE_ARGS="$NESTO_COMPOSE_ARGS" \
        DEPLOY_INFRA_SERVICES="postgres minio cloudflared" \
        DEPLOY_SETUP_SERVICES="minio-setup" \
        DEPLOY_STATE_DIR="$NESTO_STATE" \
        DEPLOY_ENV_FILE="$NESTO_ENV_FILE" \
        EDGE_MODE=tunnel \
        bash "$@"
  )
}

nesto_fetch() { git -C "$NESTO_APP" fetch --quiet origin '+refs/heads/main:refs/remotes/origin/main'; }
nesto_on_main() { git -C "$NESTO_APP" merge-base --is-ancestor "$1" origin/main; }
nesto_checkout() { git -C "$NESTO_APP" checkout --quiet --detach "$1"; }

# Retag a pulled image as the local name deploy.sh runs (nesto-<name>:<sha>), then drop the registry reference: with
# the containerd image store a digest (or :<sha>) reference keeps the image named, so nesto_prune would never reclaim
# it. The image stays under its local tag.
nesto_retag() {
  local ref="$1" name="$2" sha="$3"
  docker tag "$ref" "$name:$sha" || return 1
  if ! docker image rm "$ref" >/dev/null 2>&1; then
    nesto_log "pull: could not drop the reference $ref (the prune may not reclaim it)"
  fi
}

# The smoke test against the running Caddy, from inside its network namespace (nsenter -n: the host's curl with
# Caddy's own 127.0.0.1, so nothing is published), verified against the staging root (NESTO_CA_DIR), with the staging login
# from the root-only curl config file (-K). Expected: 200 on /, a product page, /cart, /api/health ("db":"up") and the
# admin /login, plus X-Robots-Tag on both hosts.
nesto_smoke() {
  local work rc=0
  work="$(mktemp -d)"
  _nesto_smoke "$work" || rc=$?
  rm -rf "$work"
  return "$rc"
}

_nesto_smoke() {
  local work="$1" tag
  tag="$(nesto_state_get current)"
  if [[ -z "$tag" ]]; then
    nesto_log "smoke: nothing deployed yet"
    return 1
  fi
  if [[ ! -r "$NESTO_SMOKE_AUTH" ]]; then
    nesto_log "smoke: $NESTO_SMOKE_AUTH is missing (nesto-env set-staging-auth writes it)"
    return 1
  fi
  local cid pid
  cid="$(nesto_dc "$tag" ps -q caddy 2>/dev/null | head -n 1)"
  pid="$(docker inspect -f '{{.State.Pid}}' "$cid" 2>/dev/null || true)"
  if [[ -z "$cid" || ! "$pid" =~ ^[1-9][0-9]*$ ]]; then
    nesto_log "smoke: caddy is not running"
    return 1
  fi
  local ca="$NESTO_CA_DIR/root.crt"
  if ! grep -q 'BEGIN CERTIFICATE' "$ca" 2>/dev/null; then
    nesto_log "smoke: $ca is missing (nesto-env init-ca writes it)"
    return 1
  fi

  local failed=0 code
  # _get <host> <path>: sets $code, body in $work/body, headers in $work/headers.
  _get() {
    code="$(nsenter -t "$pid" -n -- curl -sS --max-time 30 --resolve "$1:443:127.0.0.1" --cacert "$ca" \
      -K "$NESTO_SMOKE_AUTH" -o "$work/body" -D "$work/headers" -w '%{http_code}' "https://$1$2" 2>/dev/null)" ||
      code="000"
  }
  _expect() {
    local name="$1" host="$2" path="$3"
    _get "$host" "$path"
    if [[ "$code" != 200 ]]; then
      nesto_log "smoke: $name $path -> $code (expected 200)"
      failed=1
      return 1
    fi
  }
  _robots() {
    if ! grep -qi '^x-robots-tag:' "$work/headers"; then
      nesto_log "smoke: $1 has no X-Robots-Tag"
      failed=1
    fi
  }

  if _expect site "$NESTO_SITE_HOST" /; then _robots site; fi
  if _expect health "$NESTO_SITE_HOST" /api/health && ! grep -q '"db":"up"' "$work/body"; then
    nesto_log 'smoke: /api/health does not say "db":"up"'
    failed=1
  fi
  local slug=''
  if _expect products "$NESTO_SITE_HOST" '/api/products?pageSize=1'; then
    slug="$(nesto_json items 0 slug <"$work/body" || true)"
  fi
  if [[ "$slug" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
    _expect product "$NESTO_SITE_HOST" "/product/$slug" || true
  else
    nesto_log "smoke: no product to open"
    failed=1
  fi
  _expect cart "$NESTO_SITE_HOST" /cart || true
  if _expect admin "$NESTO_ADMIN_HOST" /login; then _robots admin; fi

  if ((failed)); then
    nesto_log "smoke: FAILED for $tag"
    return 1
  fi
  nesto_log "smoke: ok for $tag"
}

# nesto_json <key|index>... < json: prints the value at that path (python3 is part of Ubuntu; no jq needed).
nesto_json() {
  python3 -c '
import json, sys
d = json.loads(sys.stdin.buffer.read())
for k in sys.argv[1:]:
    if isinstance(d, list) and k.isdigit() and int(k) < len(d):
        d = d[int(k)]
    elif isinstance(d, dict) and k in d:
        d = d[k]
    else:
        sys.exit(1)
if isinstance(d, (dict, list)) or d is None:
    sys.exit(1)
sys.stdout.write(str(d))
' "$@"
}

# nesto_deploy_sha <sha> [no-smoke]: checkout, deploy.sh, smoke test; a failed smoke test checks the previous sha out
# again and runs its rollback.sh (with its own compose files). Returns 0 deployed, 1 deploy failed (the old version
# still serves), 2 smoke failed (rolled back, or nothing to roll back to). A failed sha is recorded in
# state/failed-shas. `no-smoke` is the first deploy on an empty database only (nesto-staging deploy --first): the smoke
# test needs a product, which `nesto-staging seed` adds afterwards. Callers run it as `nesto_deploy_sha ... || rc=$?`,
# which turns errexit off in here: every step checks its own result.
nesto_deploy_sha() {
  local sha="$1" smoke="${2:-smoke}" before previous
  before="$(nesto_state_get current)"
  # rollback.sh sets previous to the version it leaves (the failed one); the earlier previous is written back after a
  # smoke-failure rollback, so a later `nesto-staging rollback` never goes to the failed sha.
  previous="$(nesto_state_get previous)"
  if ! nesto_checkout "$sha"; then
    nesto_log "deploy: checkout of $sha failed; still running ${before:-none}"
    return 1
  fi
  nesto_log "deploy: $sha (running ${before:-none})"
  if ! nesto_deploy_env deploy/deploy.sh "$sha" 2>&1 | tee -a "$NESTO_LOG" >&2; then
    nesto_log "deploy: deploy.sh failed for $sha; still running ${before:-none}"
    if [[ -n "$before" ]] && ! nesto_checkout "$before"; then
      nesto_log "deploy: checkout of $before failed; app/ is left on $sha"
    fi
    nesto_mark_failed "$sha"
    return 1
  fi
  if [[ "$smoke" == no-smoke ]]; then
    nesto_log "deploy: $sha is up (first deploy, smoke test skipped: run nesto-staging seed, then nesto-staging smoke)"
    return 0
  fi
  if nesto_smoke; then
    nesto_log "deploy: $sha is live"
    return 0
  fi
  if [[ "$sha" == "$before" ]]; then
    # A redeploy of the running version: rollback.sh would go to the older previous, not back to this one. The running
    # sha is not marked failed (it is what serves); look at the logs.
    nesto_log "deploy: smoke failed on $sha, which is the running version; no rollback (rollback.sh would leave it for the older previous)"
    return 2
  fi
  nesto_mark_failed "$sha"
  if [[ -z "$before" ]]; then
    nesto_log "deploy: smoke failed for $sha and there is no previous version to go back to"
    return 2
  fi
  nesto_log "deploy: smoke failed for $sha; rolling back to $before"
  if ! nesto_checkout "$before"; then
    nesto_log "deploy: checkout of $before failed; not rolling back, check the services by hand"
    return 2
  fi
  if nesto_deploy_env deploy/rollback.sh 2>&1 | tee -a "$NESTO_LOG" >&2; then
    if [[ -n "$previous" ]]; then nesto_state_put previous "$previous"; else rm -f "$NESTO_STATE/previous"; fi
    nesto_log "deploy: back on $before (previous ${previous:-none}; $sha is not kept as a rollback target)"
  else
    nesto_log "deploy: rollback to $before FAILED; check the services by hand"
  fi
  return 2
}

# nesto_report_deploy_failure <sha> <deploy|smoke>: one `staging_deploy` event on the admin system screen ("תקלות
# ומצב המערכת"), posted from inside the api container of the release that still serves (state/current) to its own
# POST /api/internal/error-events. The X-Internal-Token is read from that container's environment, so the token never
# appears on a host command line or in the log; the message carries the first 12 characters of the sha only (under the
# scrub's 24-character token rule). Returns non-zero when the post did not land (api down, 10 s abort, not 204).
NESTO_REPORT_JS='fetch("http://127.0.0.1:3000/api/internal/error-events",{method:"POST",headers:{"content-type":"application/json","x-internal-token":process.env.INTERNAL_API_TOKEN||""},body:JSON.stringify({kind:"error",source:"staging_deploy",message:process.argv[1]}),signal:AbortSignal.timeout(10000)}).then(r=>process.exit(r.status===204?0:1),()=>process.exit(1))'
nesto_report_deploy_failure() {
  nesto_report_message "staging deploy failed: ${1:0:12} at $2"
}

# nesto_report_message <message>: the same post with any message (names and 12-character shas only, never a value).
nesto_report_message() {
  local tag
  tag="$(nesto_state_get current)"
  [[ -n "$tag" ]] || return 1
  nesto_dc "$tag" exec -T api node -e "$NESTO_REPORT_JS" "$1" </dev/null >/dev/null 2>&1
}

# nesto_setup_hash <dir>: one sha256 over the NESTO_SETUP_FILES in <dir>. setup-wsl.sh writes the same value (its own
# copy of this loop, it does not source this file) to state/setup-applied; scripts/home-kit.spec.mjs checks they agree.
nesto_setup_hash() {
  local f
  for f in "${NESTO_SETUP_FILES[@]}"; do
    [[ -f "$1/$f" ]] || return 1
    printf '%s %s\n' "$f" "$(sha256sum <"$1/$f" | cut -d ' ' -f 1)"
  done | sha256sum | cut -d ' ' -f 1
}

# nesto_setup_pending: true when the checkout's setup files differ from what setup-wsl.sh last applied.
nesto_setup_pending() {
  local now
  now="$(nesto_setup_hash "$NESTO_APP/deploy/home" 2>/dev/null)" || return 1
  [[ "$now" != "$(nesto_state_get setup-applied)" ]]
}

# nesto_self_update <sha> (owner's choice, 9d-2): after a successful deploy, install the helpers of the checked-out
# <sha> into NESTO_BIN when they differ. All or nothing: every changed file must pass `bash -n` and the new nesto-pull
# must pass its self-test (with the new library next to it), else nothing is installed, the old helpers keep running
# and one event goes to the system screen. Each old copy is kept as <name>.prev; each new one is moved into place (a
# new inode, so the running puller keeps reading its own file). setup-wsl.sh files are only reported.
nesto_self_update() {
  local sha="$1" src="$NESTO_APP/deploy/home" f bad='' mode changed=()
  for f in "${NESTO_HELPERS[@]}"; do
    [[ -f "$src/$f" ]] || continue
    cmp -s "$src/$f" "$NESTO_BIN/$f" || changed+=("$f")
  done
  if ((${#changed[@]})); then
    for f in "${changed[@]}"; do
      if ! bash -n "$src/$f" 2>/dev/null; then
        bad="$f"
        break
      fi
    done
    if [[ -z "$bad" ]] && ! bash "$src/nesto-pull" self-test >/dev/null 2>&1; then bad=nesto-pull; fi
    if [[ -z "$bad" ]]; then
      for f in "${changed[@]}"; do
        if [[ "$f" == *.sh ]]; then mode=0644; else mode=0755; fi
        install -m "$mode" "$src/$f" "$NESTO_BIN/.$f.new" || bad="$f"
      done
    fi
    if [[ -n "$bad" ]]; then
      for f in "${changed[@]}"; do rm -f "$NESTO_BIN/.$f.new"; done
      nesto_log "pull: helpers NOT updated from ${sha:0:12}: $bad failed its check; the old helpers keep running"
      nesto_report_message "staging helpers not updated: ${sha:0:12}" ||
        nesto_log "pull: could not report the helper failure to the system screen"
    else
      for f in "${changed[@]}"; do
        if [[ -f "$NESTO_BIN/$f" ]]; then cp -p "$NESTO_BIN/$f" "$NESTO_BIN/$f.prev"; fi
        mv -f "$NESTO_BIN/.$f.new" "$NESTO_BIN/$f"
      done
      nesto_state_put helpers-from "$sha"
      nesto_log "pull: helpers updated from ${sha:0:12}: ${changed[*]}"
    fi
  fi
  if nesto_setup_pending; then
    nesto_state_put setup-needed "$sha"
    nesto_log "pull: warning: setup-wsl.sh files changed in ${sha:0:12}; run bash /opt/nesto/app/deploy/home/setup-wsl.sh"
  fi
  return 0
}

# Remove image sets other than current, previous and the last NESTO_KEEP_RECENT deployed (state/history), then the
# untagged leftovers of our images only (label org.opencontainers.image.revision).
nesto_prune() {
  local keep=() tag name
  keep+=("$(nesto_state_get current)" "$(nesto_state_get previous)")
  if [[ -f "$NESTO_STATE/history" ]]; then
    # A sha recorded as failed is not kept for history's sake (it is still kept while it is current or previous).
    while IFS= read -r tag; do nesto_is_failed "$tag" || keep+=("$tag"); done < <(tail -n "$NESTO_KEEP_RECENT" "$NESTO_STATE/history")
  fi
  for name in "${NESTO_IMAGES[@]}"; do
    while IFS= read -r tag; do
      nesto_is_sha "$tag" || continue
      local kept=0 k
      for k in "${keep[@]}"; do [[ "$k" == "$tag" ]] && kept=1; done
      if ((!kept)); then
        docker image rm "$name:$tag" >/dev/null 2>&1 && nesto_log "prune: removed $name:$tag"
      fi
    done < <(docker image ls --format '{{.Tag}}' "$name" 2>/dev/null)
  done
  docker image prune -f --filter 'label=org.opencontainers.image.revision' >/dev/null 2>&1 || true
}

nesto_history_add() {
  printf '%s\n' "$1" >>"$NESTO_STATE/history"
  # Keep the file short.
  tail -n 50 "$NESTO_STATE/history" >"$NESTO_STATE/.history.tmp" && mv -f "$NESTO_STATE/.history.tmp" "$NESTO_STATE/history"
}
