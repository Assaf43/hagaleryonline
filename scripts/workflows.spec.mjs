import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { afterEach, describe, expect, it } from 'vitest';

// Spec 9c.4 (decisions 103, 113): the GHCR publish job and the :staging pointer in ci.yml, and the staging-pin
// workflow (the remote rollback of the home staging). The workflows are parsed as YAML; the shell steps that decide
// (the pointer move, the sha checks) are also run in bash against fake docker / git or a throwaway git repository.

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = ['ci.yml', 'staging-pin.yml'];
const raw = Object.fromEntries(
  WORKFLOWS.map((f) => [f, readFileSync(join(root, '.github/workflows', f), 'utf8').replaceAll('\r\n', '\n')]),
);
const wf = Object.fromEntries(WORKFLOWS.map((f) => [f, yaml.load(raw[f])]));
const ci = wf['ci.yml'];
const pin = wf['staging-pin.yml'];
const hasBash = spawnSync('bash', ['-c', 'true']).status === 0;
if (!hasBash) console.warn('workflows.spec: bash not found on PATH, the script cases are skipped');

const SHA = 'a'.repeat(40);
const OWNER = 'ghcr.io/assaf43';
const IMAGES = ['nesto-app', 'nesto-caddy', 'nesto-backup'];
const MAIN_ONLY = "github.event_name == 'push' && github.ref == 'refs/heads/main'";
const SHA_PIN = /^[^@\s]+@[0-9a-f]{40}$/;

/** Every job of every workflow as [file, id, job]. */
const allJobs = () => WORKFLOWS.flatMap((f) => Object.entries(wf[f].jobs).map(([id, job]) => [f, id, job]));
const stepOf = (job, name) => {
  const step = job.steps.find((s) => s.name === name);
  if (!step) throw new Error(`no step "${name}"`);
  return step;
};
const stepIndex = (job, pred) => job.steps.findIndex(pred);
/** All strings anywhere in a value (step `with`, env, run ...). */
const strings = (v) =>
  typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];

let dirs = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'workflows-spec-')).replaceAll('\\', '/');
  dirs.push(d);
  return d;
};
const exe = (path, text) => {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
};
/** Runs a step's `run:` script in bash, as the runner does, with its env plus `env`. */
function runStep(step, env, { cwd, bin } = {}) {
  const dir = tempDir();
  const file = `${dir}/step.sh`;
  writeFileSync(file, step.run);
  const r = spawnSync('bash', ['-e', file], {
    cwd: cwd ?? dir,
    encoding: 'utf8',
    env: { ...process.env, ...env, ...(bin ? { PATH: `${bin}${delimiter}${process.env.PATH}` } : {}) },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

/** Fake docker (logs its arguments; `imagetools inspect --raw` prints one body per repository, or fails for the
 * repositories in $FAKE_MISSING) and fake git (`ls-remote` answers $FAKE_HEAD for main). */
function fakes() {
  const bin = `${tempDir()}/bin`;
  mkdirSync(bin);
  const log = `${dirname(bin)}/docker.log`;
  exe(
    `${bin}/docker`,
    `#!/usr/bin/env bash
echo "$*" >> "${log}"
if [[ "$1 $2 $3" == "buildx imagetools inspect" ]]; then
  ref="\${@: -1}"
  for m in \${FAKE_MISSING:-}; do [[ "$ref" == *"/$m:"* ]] && exit 1; done
  echo "manifest of \${ref%:*}"
fi
exit 0
`,
  );
  exe(
    `${bin}/git`,
    `#!/usr/bin/env bash
if [[ "$1" == ls-remote ]]; then
  [[ "$FAKE_HEAD" == fail ]] && { echo "fatal: unable to access the repository" >&2; exit 128; }
  echo "ls-remote" >> "${dirname(log)}/git.log"
  printf '%s\\trefs/heads/main\\n' "$FAKE_HEAD"; exit 0
fi
exit 1
`,
  );
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const gitLog = `${dirname(bin)}/git.log`;
  const lsRemotes = () => (existsSync(gitLog) ? readFileSync(gitLog, 'utf8').trim().split('\n').filter(Boolean) : []);
  return { bin, calls, lsRemotes };
}

describe('workflows (spec 9c.4)', () => {
  it('publish never tags latest', () => {
    for (const f of WORKFLOWS) {
      expect(raw[f], f).not.toMatch(/:latest\b|type=raw,value=latest|latest=true/);
    }
    const publish = ci.jobs.publish;
    expect(publish.needs).toEqual(expect.arrayContaining(['check', 'docker', 'a11y']));
    const builds = publish.steps.filter((s) => s.uses?.startsWith('docker/build-push-action@'));
    expect(builds.map((s) => s.with.target).sort()).toEqual(['app', 'backup', 'caddy']);
    for (const s of builds) {
      const name = `nesto-${s.with.target}`;
      // Exactly one tag: <owner>/<name>:<sha>.
      expect(s.with.tags.trim().split(/[\n,]/)).toEqual([`${OWNER}/${name}:\${{ github.sha }}`]);
      expect(s.with.push).toBe(true);
      expect(s.with.platforms).toBe('linux/amd64');
      expect(s.with.provenance).toBe(false);
      expect(s.with.sbom).toBe(false);
      expect(s.with['build-args']).toBe('APP_VERSION=${{ github.sha }}');
      expect(s.with.labels).toContain('org.opencontainers.image.revision=${{ github.sha }}');
      expect(s.with['cache-from']).toBe(`type=gha,scope=${name}`);
    }
    // Every tag any workflow writes with imagetools is :staging.
    for (const [f, id, job] of allJobs()) {
      for (const s of job.steps ?? []) {
        for (const m of (s.run ?? '').matchAll(/imagetools create\b[^\n]*--tag "([^"]+)"/g)) {
          expect(m[1], `${f} ${id}`).toBe(`${OWNER}/$name:staging`);
        }
      }
    }
  });

  it('only main moves the staging tag', () => {
    // The publish job runs on a push to main or a dispatch from any branch, and never touches :staging.
    expect(ci.on).toHaveProperty('workflow_dispatch');
    expect(ci.jobs.publish.if).toBe(`(${MAIN_ONLY}) || github.event_name == 'workflow_dispatch'`);
    expect(JSON.stringify(ci.jobs.publish)).not.toContain('staging');
    // In ci.yml only the staging job mentions :staging, and only a push to main runs it.
    const movers = Object.entries(ci.jobs).filter(([, job]) => JSON.stringify(job.steps ?? []).includes(':staging'));
    expect(movers.map(([id]) => id)).toEqual(['staging']);
    const staging = ci.jobs.staging;
    expect(staging.if).toBe(MAIN_ONLY);
    expect(staging.needs).toBe('publish');
    expect(staging.concurrency).toEqual({ group: 'staging-pointer', 'cancel-in-progress': false });
    // staging-pin is the only other writer: a manual workflow, serialised with the move above.
    expect(Object.keys(pin.on)).toEqual(['workflow_dispatch']);
    expect(pin.jobs.pin.concurrency).toEqual({ group: 'staging-pointer', 'cancel-in-progress': false });

    if (!hasBash) return;
    const move = stepOf(staging, 'Move :staging (caddy, backup, then app)');
    expect(move.env.SHA).toBe('${{ github.sha }}');

    // Still the head of main: all three :<sha> are checked first, then caddy, backup and app LAST.
    let f = fakes();
    let r = runStep(move, { SHA, REPO_URL: 'https://example.test/repo.git', FAKE_HEAD: SHA }, { bin: f.bin });
    expect(r.code, r.out).toBe(0);
    const creates = f.calls().filter((c) => c.includes('imagetools create'));
    expect(creates).toEqual(
      ['nesto-caddy', 'nesto-backup', 'nesto-app'].map(
        (n) => `buildx imagetools create --prefer-index=false --tag ${OWNER}/${n}:staging ${OWNER}/${n}:${SHA}`,
      ),
    );
    const firstCreate = f.calls().findIndex((c) => c.includes('imagetools create'));
    for (const n of IMAGES) {
      expect(f.calls().indexOf(`buildx imagetools inspect --raw ${OWNER}/${n}:${SHA}`)).toBeLessThan(firstCreate);
    }

    // main moved on while this run built: an older run never moves :staging back.
    f = fakes();
    r = runStep(move, { SHA, REPO_URL: 'https://example.test/repo.git', FAKE_HEAD: 'b'.repeat(40) }, { bin: f.bin });
    expect(r.code, r.out).toBe(0);
    expect(f.calls().filter((c) => c.includes('imagetools create'))).toEqual([]);

    // An image missing: nothing moves.
    f = fakes();
    r = runStep(
      move,
      { SHA, REPO_URL: 'https://example.test/repo.git', FAKE_HEAD: SHA, FAKE_MISSING: 'nesto-backup' },
      { bin: f.bin },
    );
    expect(r.code).not.toBe(0);
    expect(f.calls().filter((c) => c.includes('imagetools create'))).toEqual([]);
  });

  it('staging-verify alerts when staging does not serve the merged sha within 15 minutes', { timeout: 60_000 }, () => {
    const verify = ci.jobs['staging-verify'];
    expect(verify.if).toBe(ci.jobs.staging.if);
    expect(verify.needs).toBe('staging');
    expect(verify['runs-on']).toBe('ubuntu-latest');
    expect(JSON.stringify(verify)).not.toContain('secrets.');
    // No action at all (no checkout, nothing to pin): curl, jq and git are on the runner.
    expect(verify.steps.every((s) => !s.uses)).toBe(true);
    const step = stepOf(verify, 'Wait for staging to serve this sha');
    expect(step.env).toMatchObject({
      SHA: '${{ github.sha }}',
      HEALTH_URL: 'https://staging.hagaleryonline.co.il/api/health',
      BUDGET_SECONDS: '900',
      INTERVAL_SECONDS: '30',
    });
    expect(step.run).toContain('curl -fsS --max-time 10 "$HEALTH_URL"');
    expect(step.run).toContain('.release');
    expect(step.run).toContain('git ls-remote "$REPO_URL" refs/heads/main');

    if (!hasBash) return;
    /** Fake curl answering the lines of $FAKE_ANSWERS in turn (`fail` = exit 22), fake jq, fake git. */
    const harness = () => {
      const f = fakes();
      const dir = dirname(f.bin);
      const answers = `${dir}/answers`;
      const curlLog = `${dir}/curl.log`;
      exe(
        `${f.bin}/curl`,
        `#!/usr/bin/env bash
echo "$*" >> "${curlLog}"
line="$(head -n 1 "${answers}")"
tail -n +2 "${answers}" > "${answers}.next"; mv "${answers}.next" "${answers}"
[[ -z "$line" || "$line" == fail ]] && exit 22
printf '%s' "$line"
`,
      );
      exe(
        `${f.bin}/jq`,
        `#!/usr/bin/env bash
[[ "$*" == "-r .release // empty" ]] || { echo "unexpected jq filter: $*" >&2; exit 3; }
exec node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v;try{v=JSON.parse(s)}catch{process.exit(5)}if(typeof v?.release==="string")console.log(v.release)})'
`,
      );
      const run = (lines, extra) => {
        writeFileSync(answers, lines.map((l) => `${l}\n`).join(''));
        return runStep(
          step,
          { ...step.env, SHA, REPO_URL: 'https://example.test/repo.git', INTERVAL_SECONDS: '0', ...extra },
          { bin: f.bin },
        );
      };
      const curls = () => (existsSync(curlLog) ? readFileSync(curlLog, 'utf8').trim().split('\n').filter(Boolean) : []);
      return { run, curls, lsRemotes: f.lsRemotes };
    };
    const health = (release) => JSON.stringify({ status: 'ok', db: 'up', ...(release ? { release } : {}) });
    const OTHER = 'b'.repeat(40);

    // Serving the sha on the first poll.
    let h = harness();
    let r = h.run([health(SHA)], { FAKE_HEAD: SHA });
    expect(r.code, r.out).toBe(0);
    expect(h.curls()).toEqual(['-fsS --max-time 10 https://staging.hagaleryonline.co.il/api/health']);

    // The old release, a failed request, no release field, then the sha: polled until it shows.
    h = harness();
    r = h.run([health(OTHER), 'fail', health(), health(SHA)], { FAKE_HEAD: SHA });
    expect(r.code, r.out).toBe(0);
    expect(h.curls()).toHaveLength(4);
    // main is read on every poll that did not show the sha.
    expect(h.lsRemotes()).toHaveLength(3);

    // Out of time while main still points at this sha: the alert.
    for (const lines of [[health(OTHER)], ['fail'], [health()]]) {
      h = harness();
      r = h.run(lines, { FAKE_HEAD: SHA, BUDGET_SECONDS: '0' });
      expect(r.code, r.out).toBe(1);
      expect(r.out).toMatch(/::error::.*nesto-staging status/);
      expect(r.out).toMatch(/::error::.*paused/);
      expect(r.out).toMatch(/::error::.*nesto-staging resume/);
      expect(r.out).toMatch(/::error::.*ASUS/);
    }

    // main moved past this sha: the notice on the first poll, without waiting out the 15 minutes (full budget here).
    h = harness();
    r = h.run([health(OTHER)], { FAKE_HEAD: OTHER });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`::notice::main moved on to ${OTHER}`);
    expect(r.out).not.toContain('::error::');
    expect(h.curls()).toHaveLength(1);

    // A failed ls-remote is a blip, not a bare exit: polling goes on, and out of time it is the explained error.
    h = harness();
    r = h.run([health(OTHER), health(OTHER)], { FAKE_HEAD: 'fail', BUDGET_SECONDS: '0' });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/::error::.*nesto-staging status/);
    h = harness();
    r = h.run([health(OTHER), health(SHA)], { FAKE_HEAD: 'fail', BUDGET_SECONDS: '60' });
    expect(r.code, r.out).toBe(0);
    expect(h.curls()).toHaveLength(2);
  });

  it('a11y runs the Playwright + axe harness on every PR and push (9d-1)', () => {
    const a11y = ci.jobs.a11y;
    expect(a11y, 'job a11y').toBeDefined();
    expect(a11y.if, 'runs on every event, like check').toBeUndefined();
    expect(a11y.needs).toBe('check');
    expect(a11y.permissions).toEqual({ contents: 'read' });
    expect(a11y['runs-on']).toBe('ubuntu-latest');
    expect(JSON.stringify(a11y)).not.toContain('secrets.');
    // Postgres 18 as in check, a database whose name ends in _a11y (start-stack refuses any other).
    const pg = a11y.services.postgres;
    expect(pg.image).toBe(ci.jobs.check.services.postgres.image);
    expect(pg.env.POSTGRES_DB).toBe('hagalery_a11y');
    expect(new URL(a11y.env.DATABASE_URL).pathname).toBe('/hagalery_a11y');
    // Throwaway literals only: every value of the job env is a plain string, never an expression.
    for (const [k, v] of Object.entries(a11y.env)) expect(String(v), k).not.toContain('${{');

    const runs = a11y.steps.map((s) => s.run ?? '');
    const at = (text) => runs.findIndex((r) => r.includes(text));
    const order = [
      'npm ci',
      'npm run build',
      'npm run db:migrate',
      'npm run db:seed',
      'node e2e/stack/start-stack.mjs',
      'npx playwright install --with-deps chromium',
      'npm run test:a11y -- --project=mobile --project=tablet --project=desktop --project=mobile-dark',
    ];
    for (const text of order) expect(at(text), text).toBeGreaterThanOrEqual(0);
    for (let i = 1; i < order.length; i++) {
      if (order[i].startsWith('npx playwright')) continue;
      expect(at(order[i]), `${order[i - 1]} before ${order[i]}`).toBeGreaterThan(at(order[i - 1]));
    }

    // Browsers cached under ~/.cache/ms-playwright, keyed on the Playwright version from package-lock.json.
    const cache = a11y.steps.find((s) => s.uses?.startsWith('actions/cache@'));
    expect(cache?.with.path).toBe('~/.cache/ms-playwright');
    const versionStep = a11y.steps.find((s) => (s.run ?? '').includes('package-lock.json'));
    expect(versionStep?.id, 'the step that reads the version').toBeTypeOf('string');
    expect(versionStep.run).toContain('node_modules/@playwright/test');
    expect(cache.with.key).toContain(`steps.${versionStep.id}.outputs.version`);
    expect(a11y.steps.indexOf(versionStep)).toBeLessThan(a11y.steps.indexOf(cache));

    // The HTML report only on failure (no secrets in this job, so it is safe to upload); the stack always stopped last.
    const upload = a11y.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    expect(upload?.if).toBe('failure()');
    expect(upload.with.path).toBe('e2e/playwright-report');
    const last = a11y.steps.at(-1);
    expect(last.if).toBe('always()');
    expect(last.run).toContain('node e2e/stack/stop-stack.mjs');
  });

  it('check typechecks the e2e harness after the build', () => {
    const runs = ci.jobs.check.steps.map((s) => s.run ?? '');
    const build = runs.indexOf('npm run build');
    const typecheck = runs.indexOf('npm run typecheck:e2e');
    expect(build).toBeGreaterThanOrEqual(0);
    expect(typecheck).toBeGreaterThan(build);
  });

  it('every job declares permissions', () => {
    for (const f of WORKFLOWS) expect(wf[f].permissions, `${f} top level`).toEqual({});
    const writers = { 'ci.yml publish': 1, 'ci.yml staging': 1, 'staging-pin.yml pin': 1 };
    // staging-verify reads only public URLs (staging's health, git ls-remote of the public repo): no token at all.
    expect(ci.jobs['staging-verify'].permissions).toEqual({});
    for (const [f, id, job] of allJobs()) {
      const key = `${f} ${id}`;
      expect(job.permissions, key).toBeTypeOf('object');
      if (key === 'ci.yml staging-verify') continue;
      expect(job.permissions, key).toHaveProperty('contents', 'read');
      for (const [scope, level] of Object.entries(job.permissions)) {
        if (scope === 'packages' && writers[key]) expect(level, key).toBe('write');
        else expect(level, `${key} ${scope}`).toBe('read');
      }
      if (writers[key]) expect(job.permissions, key).toEqual({ contents: 'read', packages: 'write' });
    }
  });

  it('secret-using steps pin actions by sha', () => {
    const seesSecrets = (job) =>
      JSON.stringify(job).includes('secrets.') || Object.values(job.permissions ?? {}).includes('write');
    const pinned = [];
    for (const [f, id, job] of allJobs()) {
      if (!seesSecrets(job)) continue;
      for (const s of job.steps) {
        if (s.uses) {
          expect(s.uses, `${f} ${id}`).toMatch(SHA_PIN);
          // The version sits in a comment on the same line.
          expect(raw[f], s.uses).toMatch(new RegExp(`uses: ${s.uses.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')} # v\\d`));
          pinned.push(`${f} ${id}`);
        }
        // A secret only as the docker/login-action password, never in a script or its env.
        for (const [k, v] of Object.entries(s)) {
          if (k === 'with' && s.uses?.startsWith('docker/login-action@')) {
            expect(v.password).toBe('${{ secrets.GITHUB_TOKEN }}');
            expect(v.registry).toBe('ghcr.io');
            continue;
          }
          for (const text of strings(v)) expect(text, `${f} ${id} ${k}`).not.toContain('secrets.');
        }
      }
    }
    expect(new Set(pinned)).toEqual(new Set(['ci.yml publish', 'ci.yml staging', 'staging-pin.yml pin']));
    // No workflow puts an expression an outsider controls straight into a script.
    for (const [f, id, job] of allJobs()) {
      for (const s of job.steps ?? []) {
        expect(s.run ?? '', `${f} ${id}`).not.toMatch(/\$\{\{\s*(inputs\.|github\.event\.|github\.head_ref)/);
      }
    }
    // The lint images are pinned by tag and digest.
    const lint = JSON.stringify(ci.jobs['lint-deploy'].steps);
    expect(lint).toMatch(/koalaman\/shellcheck:v[\d.]+@sha256:[0-9a-f]{64}/);
    expect(lint).toMatch(/rhysd\/actionlint:[\d.]+@sha256:[0-9a-f]{64}/);
  });

  it('pin refuses a sha that is not on main', () => {
    const job = pin.jobs.pin;
    expect(pin.on.workflow_dispatch.inputs.sha).toMatchObject({ required: true, type: 'string' });
    expect(pin.concurrency).toEqual({ group: 'staging-pin', 'cancel-in-progress': false });
    const format = stepOf(job, 'Check the sha format');
    const onMain = stepOf(job, 'Refuse a sha that is not on main');
    const images = stepOf(job, 'Refuse a sha without all three images');
    const move = stepOf(job, 'Move :staging (caddy, backup, then app)');
    for (const s of [format, onMain, images, move]) expect(s.env.SHA).toBe('${{ inputs.sha }}');
    const checkout = stepIndex(job, (s) => s.uses?.startsWith('actions/checkout@'));
    expect(job.steps[checkout].with).toMatchObject({ ref: 'main', 'fetch-depth': 0, 'persist-credentials': false });
    // Order: format, checkout of main, on main, images, move.
    const order = [format, job.steps[checkout], onMain, images, move].map((s) => job.steps.indexOf(s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(move.run.indexOf('nesto-caddy')).toBeLessThan(move.run.indexOf('nesto-app'));

    if (!hasBash) return;
    // The format check: only 40 lowercase hex; nothing in the input runs.
    for (const bad of ['', SHA.slice(1), SHA.toUpperCase(), `${SHA}\n`, `$(touch pwned)${SHA.slice(15)}`, `${SHA};x`]) {
      const dir = tempDir();
      const r = runStep(format, { SHA: bad }, { cwd: dir });
      expect(r.code, JSON.stringify(bad)).not.toBe(0);
      expect(existsSync(`${dir}/pwned`)).toBe(false);
      if (bad) expect(r.out).not.toContain(bad.trim());
    }
    expect(runStep(format, { SHA }).code).toBe(0);

    // A real repository: main with two commits (as checked out with full history), a side branch with one more.
    const repo = tempDir();
    const git = (...args) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: repo,
        encoding: 'utf8',
      });
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
      return r.stdout.trim();
    };
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'one');
    const old = git('rev-parse', 'HEAD');
    git('commit', '-q', '--allow-empty', '-m', 'two');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('checkout', '-q', '-b', 'side');
    git('commit', '-q', '--allow-empty', '-m', 'side');
    const side = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');

    expect(runStep(onMain, { SHA: old }, { cwd: repo }).code).toBe(0);
    const offMain = runStep(onMain, { SHA: side }, { cwd: repo });
    expect(offMain.code).not.toBe(0);
    expect(offMain.out).toContain('not an ancestor of main');
    const unknown = runStep(onMain, { SHA: 'c'.repeat(40) }, { cwd: repo });
    expect(unknown.code).not.toBe(0);
    expect(unknown.out).toContain('not a commit of this repository');

    // A missing image is refused before anything moves.
    const f = fakes();
    const r = runStep(images, { SHA, FAKE_MISSING: 'nesto-caddy' }, { bin: f.bin });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`${OWNER}/nesto-caddy:${SHA} does not exist`);
    expect(runStep(images, { SHA }, { bin: fakes().bin }).code).toBe(0);
  });
});
