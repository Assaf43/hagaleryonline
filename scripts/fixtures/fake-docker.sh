#!/usr/bin/env bash
# Fake `docker` for scripts/deploy.spec.mjs, scripts/nesto-pull.spec.mjs and scripts/home-kit.spec.mjs.
# Records "IMAGE_TAG=<tag> <args>" in $FAKE_DOCKER_LOG (argv only, never stdin).
# The env check (`run --rm -i ... node - /env ...`) gets the script on stdin; it is read and dropped.
# FAKE_FAIL=image|check-env|infra|migrate|up|pull|restore makes the matching call fail ("up" only for
# IMAGE_TAG=$FAKE_FAIL_TAG). FAKE_DOCKER_SLOW=<seconds> makes `pull` slow (lock specs). FAKE_REPORT_FAIL=1 makes the
# failed-deploy report (`compose ... exec -T api node`) fail.
# Answers for the home kit: `compose version --short`, `compose ... ps -q caddy`, `inspect -f` (a pid), the product
# count of `exec -T postgres psql` ($FAKE_PRODUCT_COUNT, default 0),
# `image ls --format {{.Tag}} <name>` (the lines of
# $FAKE_DOCKER_IMAGES), and an `mc ls` listing of two dumps. A `-v <file>:/run/identity.txt:ro` mount is checked
# while the call runs: "identity=present" or "identity=absent" is appended to the log line. With FAKE_SEQ_LOG set,
# the line also goes there as "docker <line>" (the fake git writes its checkouts there too: the call order).
set -u
line="IMAGE_TAG=${IMAGE_TAG:-} $*"
args=" $* "
if [[ "$args" == *":/run/identity.txt:ro "* ]]; then
  mount="${args%%:/run/identity.txt:ro *}"
  mount="${mount##* }"
  if [[ -s "$mount" ]]; then line="$line identity=present"; else line="$line identity=absent"; fi
fi
echo "$line" >> "${FAKE_DOCKER_LOG:?}"
if [[ -n "${FAKE_SEQ_LOG:-}" ]]; then echo "docker $line" >> "$FAKE_SEQ_LOG"; fi
if [[ "$args" == *" run --rm -i "* ]]; then cat >/dev/null; fi
if [[ -n "${FAKE_REPORT_FAIL:-}" && "$args" == *" exec -T api node "* ]]; then exit 1; fi
case "${FAKE_FAIL:-}" in
  image) [[ "$args" == *" image inspect "* ]] && exit 1 ;;
  check-env) [[ "$args" == *" run --rm -i "* ]] && exit 1 ;;
  migrate) [[ "$args" == *" run "* && "$args" == *" migrate "* ]] && exit 1 ;;
  infra) [[ "$args" == *" up "* && "$args" != *" --no-deps "* ]] && exit 1 ;;
  up) [[ "$args" == *" up "* && "$args" == *" --no-deps "* && "${IMAGE_TAG:-}" == "${FAKE_FAIL_TAG:-}" ]] && exit 1 ;;
  pull) [[ "$args" == " pull "* ]] && exit 1 ;;
  restore) [[ "$args" == *" restore-db "* ]] && exit 1 ;;
esac
case "$args" in
  " pull "*)
    if [[ -n "${FAKE_DOCKER_SLOW:-}" ]]; then sleep "$FAKE_DOCKER_SLOW"; fi
    ;;
  " compose version --short ") echo "2.40.0" ;;
  *" ps -q caddy "*) echo "fakecaddycid" ;;
  *" exec -T postgres psql "*) echo "${FAKE_PRODUCT_COUNT:-0}" ;;
  " inspect -f "*) echo "4242" ;;
  " image ls --format {{.Tag}} "*)
    if [[ -n "${FAKE_DOCKER_IMAGES:-}" && -f "$FAKE_DOCKER_IMAGES" ]]; then cat "$FAKE_DOCKER_IMAGES"; fi
    ;;
  *" --entrypoint mc "*" ls "*)
    echo "[2026-11-30 00:30:01 UTC] 2.0KiB STANDARD 2026-11-30/nesto-2026-11-30T00:30:00.000Z.dump.age"
    echo "[2026-11-30 00:30:02 UTC]   120B STANDARD 2026-11-30/nesto-2026-11-30T00:30:00.000Z.counts.json.age"
    echo "[2026-12-01 00:30:01 UTC] 2.0KiB STANDARD 2026-12-01/nesto-2026-12-01T00:30:00.000Z.dump.age"
    ;;
esac
exit 0
