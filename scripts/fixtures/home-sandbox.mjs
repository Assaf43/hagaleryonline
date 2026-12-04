// A throwaway /opt/nesto for scripts/nesto-pull.spec.mjs and scripts/home-kit.spec.mjs: NESTO_ROOT with app/ (the
// repo's deploy files, so the real deploy.sh / rollback.sh run), env/, state/, log/, plus fakes on PATH:
// docker (fake-docker.sh), curl (fake-registry.mjs), git, nsenter and, where util-linux is missing (Git Bash on
// Windows), flock. Sentinel secrets are planted so a spec can prove they never leak.
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..').replaceAll('\\', '/');
export const hasBash = spawnSync('bash', ['-c', 'true']).status === 0;
const hasFlock = hasBash && spawnSync('bash', ['-c', 'command -v flock']).status === 0;
const python = ['python3', 'python'].find((cmd) => spawnSync(cmd, ['-c', 'print(1)']).status === 0);

export const SECRETS = {
  tunnel: 'sentinel-tunnel-token-0123456789abcdef',
  password: 'sentinel-staging-password-0123',
  minio: 'sentinel-minio-root-password-0123456789',
  registry: 'sentinel-registry-token',
  caKey: 'sentinel-staging-root-key',
};

const FAKE_GIT = `#!/usr/bin/env bash
# Fake git: origin/main holds the shas listed in $FAKE_GIT_MAIN; checkout records the head in <dir>/.fake-head (and
# "git checkout <sha>" in $FAKE_SEQ_LOG); FAKE_FAIL=checkout makes checkout fail.
echo "$*" >> "$FAKE_GIT_LOG"
dir=.
if [[ "$1" == -C ]]; then dir="$2"; shift 2; fi
case "$1" in
  fetch) [[ "\${FAKE_FAIL:-}" == fetch ]] && exit 1; exit 0 ;;
  merge-base) grep -qxF "$3" "$FAKE_GIT_MAIN" ;;
  checkout)
    [[ "\${FAKE_FAIL:-}" == checkout ]] && exit 1
    echo "git checkout \${@: -1}" >> "$FAKE_SEQ_LOG"
    printf '%s\\n' "\${@: -1}" > "$dir/.fake-head" ;;
  cat-file) exit 0 ;;
  clone) mkdir -p "\${@: -1}/.git" ;;
  *) exit 0 ;;
esac
`;

const FAKE_NSENTER = `#!/usr/bin/env bash
# Fake nsenter: drops the options up to -- and runs the rest (the network namespace is the test machine's).
echo "$*" >> "$FAKE_NSENTER_LOG"
while [[ $# -gt 0 && "$1" != -- ]]; do shift; done
shift
exec "$@"
`;

const FAKE_FLOCK = `#!/usr/bin/env bash
# Fake flock -w <seconds> <fd> for Git Bash (no util-linux): a mkdir lock next to the fd's file, owned by the caller's
# pid and free again once that process is gone (as the kernel lock would be).
wait=0
fd=
while [[ $# -gt 0 ]]; do case "$1" in -w) wait="$2"; shift 2 ;; *) fd="$1"; shift ;; esac; done
lock="$(readlink "/proc/$$/fd/$fd").fake"
end=$((SECONDS + \${wait%.*}))
while :; do
  if mkdir "$lock" 2>/dev/null; then echo "$PPID" > "$lock/pid"; exit 0; fi
  owner="$(cat "$lock/pid" 2>/dev/null)"
  if [[ -n "$owner" ]] && ! kill -0 "$owner" 2>/dev/null; then rm -rf "$lock"; continue; fi
  ((SECONDS >= end)) && exit 1
  sleep 0.2
done
`;

const script = (path, text) => {
  writeFileSync(path, text.replaceAll('\r\n', '\n'));
  chmodSync(path, 0o755);
};

/** A fresh sandbox. Returns paths, an env for spawn, and helpers. */
export function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'home-kit-')).replaceAll('\\', '/');
  const nestoRoot = `${dir}/opt-nesto`;
  const app = `${nestoRoot}/app`;
  const bin = `${dir}/bin`;
  for (const d of [
    bin,
    `${app}/deploy/home`,
    `${app}/.git`,
    `${nestoRoot}/env/caddy-ca`,
    `${nestoRoot}/state`,
    `${nestoRoot}/log`,
  ])
    mkdirSync(d, { recursive: true });
  for (const f of [
    'docker-compose.prod.yml',
    'deploy/home/docker-compose.home.yml',
    'deploy/deploy.sh',
    'deploy/rollback.sh',
    'deploy/check-env.mjs',
    'deploy/cloudflare-ips.txt',
  ])
    copyFileSync(join(root, f), `${app}/${f}`);

  copyFileSync(join(root, 'scripts/fixtures/fake-docker.sh'), `${bin}/docker`);
  chmodSync(`${bin}/docker`, 0o755);
  script(`${bin}/curl`, `#!/usr/bin/env bash\nexec node "${root}/scripts/fixtures/fake-registry.mjs" "$@"\n`);
  script(`${bin}/git`, FAKE_GIT);
  script(`${bin}/nsenter`, FAKE_NSENTER);
  if (!hasFlock) script(`${bin}/flock`, FAKE_FLOCK);
  // python3 on PATH under that name (Windows may only have `python`).
  if (python && python !== 'python3') script(`${bin}/python3`, `#!/usr/bin/env bash\nexec ${python} "$@"\n`);

  const files = {
    dockerLog: `${dir}/docker.log`,
    curlLog: `${dir}/curl.log`,
    gitLog: `${dir}/git.log`,
    nsenterLog: `${dir}/nsenter.log`,
    seqLog: `${dir}/seq.log`,
    registry: `${dir}/registry.json`,
    main: `${dir}/main.txt`,
    images: `${dir}/images.txt`,
  };
  for (const f of [files.dockerLog, files.curlLog, files.gitLog, files.nsenterLog, files.seqLog, files.main])
    writeFileSync(f, '');
  writeFileSync(
    `${nestoRoot}/env/staging.env`,
    `APP_ENV=staging\nEDGE_MODE=tunnel\nCLOUDFLARED_TOKEN='${SECRETS.tunnel}'\nMINIO_ROOT_PASSWORD=${SECRETS.minio}\n`,
  );
  // The staging root (nesto-env init-ca); the smoke test verifies against root.crt.
  writeFileSync(
    `${nestoRoot}/env/caddy-ca/root.crt`,
    '-----BEGIN CERTIFICATE-----\nZmFrZQ==\n-----END CERTIFICATE-----\n',
  );
  writeFileSync(
    `${nestoRoot}/env/caddy-ca/root.key`,
    `-----BEGIN PRIVATE KEY-----\n${SECRETS.caKey}\n-----END PRIVATE KEY-----\n`,
  );
  writeFileSync(`${nestoRoot}/env/smoke-auth`, `user = "stg-user:${SECRETS.password}"\n`);

  const env = {
    ...process.env,
    NESTO_SEED_SETTLE_SECONDS: '0',
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    NESTO_ROOT: nestoRoot,
    NESTO_LOCK_WAIT: '30',
    FAKE_DOCKER_LOG: files.dockerLog,
    FAKE_CURL_LOG: files.curlLog,
    FAKE_GIT_LOG: files.gitLog,
    FAKE_GIT_MAIN: files.main,
    FAKE_NSENTER_LOG: files.nsenterLog,
    FAKE_SEQ_LOG: files.seqLog,
    FAKE_REGISTRY: files.registry,
    FAKE_DOCKER_IMAGES: files.images,
  };
  const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
  const lines = (path) => read(path).split('\n').filter(Boolean);
  return {
    dir,
    nestoRoot,
    app,
    bin,
    files,
    env,
    read,
    lines,
    state: (name) => (existsSync(`${nestoRoot}/state/${name}`) ? read(`${nestoRoot}/state/${name}`).trim() : null),
    setState: (name, value) => writeFileSync(`${nestoRoot}/state/${name}`, `${value}\n`),
    clearState: (name) => rmSync(`${nestoRoot}/state/${name}`, { force: true }),
    registry: (state) => writeFileSync(files.registry, JSON.stringify(state)),
    onMain: (...shas) => writeFileSync(files.main, shas.map((s) => `${s}\n`).join('')),
    /** Runs a deploy/home script to the end. */
    run(name, args = [], extra = {}, input) {
      const r = spawnSync('bash', [`${root}/deploy/home/${name}`, ...args], {
        encoding: 'utf8',
        env: { ...env, ...extra },
        input,
        timeout: 120_000,
      });
      return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
    },
    /** Starts a deploy/home script; resolves when it ends. */
    start(name, args = [], extra = {}) {
      return new Promise((resolve) => {
        const child = spawn('bash', [`${root}/deploy/home/${name}`, ...args], { env: { ...env, ...extra } });
        let out = '';
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (out += d));
        child.on('close', (code) => resolve({ code, out }));
      });
    },
  };
}
