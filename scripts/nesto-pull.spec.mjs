import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { digestOf } from './fixtures/fake-registry.mjs';
import { SECRETS, hasBash, root, sandbox } from './fixtures/home-sandbox.mjs';

// Spec 9c.1 (decision 113, Review Focus 4): the home staging puller against a fake GHCR, docker, git and smoke test.
if (!hasBash) console.warn('nesto-pull.spec: bash not found on PATH, specs skipped');

const S0 = '0'.repeat(39) + 'a';
const S1 = '1'.repeat(39) + 'b';
const S2 = '2'.repeat(39) + 'c';
const H = (n) => `${String(n).repeat(39)}d`;

/** The three images of each sha, and :staging on nesto-app at `pointer`. */
const registryFor = (pointer, shas, extra = {}) => {
  const repos = { 'nesto-app': { staging: pointer }, 'nesto-caddy': {}, 'nesto-backup': {} };
  for (const sha of shas) for (const repo of Object.keys(repos)) repos[repo][sha] = sha;
  return { repos, ...extra };
};

let box;
beforeEach(() => {
  box = sandbox();
  // Running S0 (deployed earlier), no previous.
  box.setState('current', S0);
  box.onMain(S0, S1, S2);
});

const docker = () => box.lines(box.files.dockerLog);
const pointer = (state) => digestOf(state, 'nesto-app', 'staging');
const pullLog = () => box.read(`${box.nestoRoot}/log/pull.log`);

describe.skipIf(!hasBash)('nesto-pull', { timeout: 300_000 }, () => {
  it('same digest does nothing', () => {
    const reg = registryFor(S1, [S1]);
    box.registry(reg);
    box.setState('last-seen', pointer(reg));
    const r = box.run('nesto-pull');
    expect(r.code, r.out).toBe(0);
    expect(docker()).toEqual([]);
    expect(box.lines(box.files.gitLog)).toEqual([]);
    expect(box.state('current')).toBe(S0);
  });

  it('new digest on main deploys', () => {
    const reg = registryFor(S1, [S0, S1]);
    box.registry(reg);
    const r = box.run('nesto-pull');
    expect(r.code, r.out).toBe(0);
    const c = docker();
    // Pulled by digest, each image the digest of its own :<sha>, then retagged to the local names deploy.sh runs.
    for (const repo of ['nesto-app', 'nesto-caddy', 'nesto-backup']) {
      const d = repo === 'nesto-app' ? pointer(reg) : digestOf(reg, repo, S1);
      expect(c).toContain(`IMAGE_TAG= pull --quiet ghcr.io/assaf43/${repo}@${d}`);
      expect(c).toContain(`IMAGE_TAG= tag ghcr.io/assaf43/${repo}@${d} ${repo}:${S1}`);
      // The digest reference is dropped after the retag (containerd keeps an image named by it, so the prune could
      // never reclaim it); the image stays under its local tag.
      const tagAt = c.indexOf(`IMAGE_TAG= tag ghcr.io/assaf43/${repo}@${d} ${repo}:${S1}`);
      expect(c.indexOf(`IMAGE_TAG= image rm ghcr.io/assaf43/${repo}@${d}`)).toBeGreaterThan(tagAt);
    }
    expect(c.some((l) => / image rm nesto-[a-z]+:/.test(l))).toBe(false);
    // deploy.sh with the home settings: both compose files, the env file, tunnel mode, MinIO and cloudflared first.
    const check = c.find((l) => / run --rm -i /.test(l));
    expect(check).toContain('/compose-2.yml:ro');
    expect(check).toContain(' -e EDGE_MODE ');
    expect(check).toContain(`/opt-nesto/env/staging.env:/env:ro`);
    expect(
      c.some(
        (l) =>
          l.startsWith(
            `IMAGE_TAG=${S1} compose -p nesto -f docker-compose.prod.yml -f deploy/home/docker-compose.home.yml --env-file `,
          ) && l.endsWith('up -d --wait postgres minio cloudflared'),
      ),
    ).toBe(true);
    expect(c.some((l) => l.endsWith(' run --rm minio-setup'))).toBe(true);
    expect(c.some((l) => l.endsWith(' --profile deploy run --rm migrate'))).toBe(true);
    // The smoke test ran inside Caddy's network namespace with the login file.
    expect(box.read(box.files.nsenterLog)).toContain('-t 4242 -n -- curl');
    const smoke = box.lines(box.files.curlLog).filter((l) => l.includes('staging.hagaleryonline.co.il'));
    expect(smoke.length).toBeGreaterThanOrEqual(6);
    expect(smoke.every((l) => l.includes('--resolve') && l.includes('/opt-nesto/env/smoke-auth'))).toBe(true);
    // Verified against the pre-generated staging root, never a file read out of the caddy container.
    expect(smoke.every((l) => l.includes('"--cacert"') && l.includes('/opt-nesto/env/caddy-ca/root.crt'))).toBe(true);
    expect(c.some((l) => / exec /.test(l))).toBe(false);
    expect(box.read(`${box.app}/.fake-head`).trim()).toBe(S1);
    expect([box.state('current'), box.state('previous'), box.state('last-seen')]).toEqual([S1, S0, pointer(reg)]);
    expect(box.state('failed-digests')).toBeNull();
    // Registry calls carried the anonymous token on stdin only.
    const registryCalls = box
      .lines(box.files.curlLog)
      .map((l) => JSON.parse(l))
      .filter((l) => l.argv.some((a) => a.includes('/v2/')));
    expect(registryCalls.length).toBeGreaterThan(0);
    expect(registryCalls.every((l) => l.bearer && l.argv.includes('-K') && l.argv.includes('-'))).toBe(true);
  });

  it('sha not on main is refused', () => {
    box.onMain(S0);
    const reg = registryFor(S1, [S1]);
    box.registry(reg);
    const r = box.run('nesto-pull');
    expect(r.code).toBe(1);
    expect(pullLog()).toContain(`${S1} is not on main; refused, still running ${S0}`);
    expect(docker()).toEqual([]);
    expect(box.state('last-seen')).toBeNull();
    expect(existsSync(`${box.app}/.fake-head`)).toBe(false);
    // The timer repeats it every 3 minutes: the same refusal of the same digest is logged once.
    expect(box.run('nesto-pull').code).toBe(1);
    expect(box.run('nesto-pull').code).toBe(1);
    expect(pullLog().split(`${S1} is not on main; refused`).length - 1).toBe(1);
    expect(pullLog().split(`:staging is ${pointer(reg)}`).length - 1).toBe(1);
    // Merged later: deployed, and a new refusal would be logged again.
    box.onMain(S0, S1);
    box.registry(registryFor(S1, [S0, S1]));
    const merged = box.run('nesto-pull');
    expect(merged.code, merged.out).toBe(0);
    expect(box.state('current')).toBe(S1);
    expect(box.state('last-refusal')).toBeNull();
  });

  it('a stale deploy lock left by a hard stop is removed under the pull lock', () => {
    const reg = registryFor(S1, [S0, S1]);
    box.registry(reg);
    // deploy.sh's mkdir lock, left behind by `wsl --shutdown` in the middle of a deploy.
    mkdirSync(`${box.nestoRoot}/state/.lock`);
    const r = box.run('nesto-pull');
    expect(r.code, r.out).toBe(0);
    expect(pullLog()).toContain('removed a stale deploy lock');
    expect(existsSync(`${box.nestoRoot}/state/.lock`)).toBe(false);
    expect(box.state('current')).toBe(S1);
    expect(box.state('failed-digests')).toBeNull();
  });

  it('a failed checkout stops before deploy.sh', () => {
    const reg = registryFor(S1, [S0, S1]);
    box.registry(reg);
    const r = box.run('nesto-pull', [], { FAKE_FAIL: 'checkout' });
    expect(r.code).toBe(1);
    expect(pullLog()).toContain(`deploy: checkout of ${S1} failed; still running ${S0}`);
    // The only compose call is the failure report through the running S0 (9d-1).
    const composes = docker().filter((l) => l.includes(' compose '));
    expect(composes).toHaveLength(1);
    expect(composes[0]).toMatch(new RegExp(`^IMAGE_TAG=${S0} .* exec -T api node .* at deploy$`));
    expect(docker().some((l) => l.includes(' run --rm -i '))).toBe(false);
    expect(box.state('current')).toBe(S0);
  });

  it('missing caddy or backup image is refused', () => {
    for (const missing of ['nesto-caddy', 'nesto-backup']) {
      const reg = registryFor(S1, [S1]);
      delete reg.repos[missing][S1];
      box.registry(reg);
      const r = box.run('nesto-pull');
      expect(r.code).toBe(1);
      expect(pullLog()).toContain(`${missing}:${S1} is missing; refused`);
      expect(docker()).toEqual([]);
    }
    // An image of the same tag but another revision label is refused too.
    const reg = registryFor(S1, [S1], { labels: { [`nesto-backup:${S1}`]: S2 } });
    box.registry(reg);
    expect(box.run('nesto-pull').code).toBe(1);
    expect(pullLog()).toContain(`nesto-backup:${S1} has another revision label`);
    expect(docker()).toEqual([]);
    expect(box.state('current')).toBe(S0);
  });

  it('pull failure leaves current', () => {
    box.registry(registryFor(S1, [S1]));
    const r = box.run('nesto-pull', [], { FAKE_FAIL: 'pull' });
    expect(r.code).toBe(1);
    expect(pullLog()).toContain(`still running ${S0}`);
    expect(docker().some((l) => l.includes(' compose '))).toBe(false);
    expect(box.state('current')).toBe(S0);
    expect(box.state('last-seen')).toBeNull();
    // A pull failure is transient: it is retried on the next run.
    expect(box.state('failed-digests')).toBeNull();
    expect(existsSync(`${box.app}/.fake-head`)).toBe(false);
  });

  it('smoke failure rolls back and records the digest', () => {
    const reg = registryFor(S1, [S0, S1], { smoke: { '/cart': 502 } });
    box.registry(reg);
    const r = box.run('nesto-pull');
    expect(r.code).toBe(1);
    expect(pullLog()).toContain('smoke: cart /cart -> 502');
    expect(pullLog()).toContain(`rolling back to ${S0}`);
    const ups = docker().filter((l) => l.includes(' up -d --no-deps --wait'));
    expect(ups[0]).toMatch(new RegExp(`^IMAGE_TAG=${S1} `));
    expect(ups.at(-1)).toMatch(new RegExp(`^IMAGE_TAG=${S0} `));
    // rollback.sh made the failed S1 `previous`; the earlier previous (none) is written back.
    expect([box.state('current'), box.state('previous')]).toEqual([S0, null]);
    expect(box.state('failed-shas')).toBe(S1);
    expect(box.read(`${box.app}/.fake-head`).trim()).toBe(S0);
    expect(box.state('failed-digests')).toBe(pointer(reg));
    expect(box.state('last-seen')).toBeNull();
    // S0 is checked out BEFORE rollback.sh runs, so S0's own scripts and compose files bring S0 back.
    const seq = box.lines(box.files.seqLog);
    const back = seq.lastIndexOf(`git checkout ${S0}`);
    const firstRollbackUp = seq.findIndex((l) => l.startsWith(`docker IMAGE_TAG=${S0} `) && l.includes(' up '));
    expect(back).toBeGreaterThan(seq.indexOf(`git checkout ${S1}`));
    expect(firstRollbackUp).toBeGreaterThan(back);
  });

  // 9d-1: a failed deploy is posted once to the system screen ("תקלות ומצב המערכת") from inside the running api.
  const reports = () => docker().filter((l) => l.includes(' exec -T api node '));

  it('a failed deploy posts one staging_deploy event from inside the running api, never with the token', () => {
    const token = 'sentinel-internal-api-token-0123456789abcdef';
    writeFileSync(
      `${box.nestoRoot}/env/staging.env`,
      `${box.read(`${box.nestoRoot}/env/staging.env`)}INTERNAL_API_TOKEN=${token}\n`,
    );
    const reg = registryFor(S1, [S0, S1]);
    box.registry(reg);
    const r = box.run('nesto-pull', [], { FAKE_FAIL: 'migrate' });
    expect(r.code).toBe(1);
    expect(box.state('failed-digests')).toBe(pointer(reg));
    const [report, ...more] = reports();
    expect(more).toEqual([]);
    // Through the release that still serves (S0), with the message as the last argument: the 12-char sha stays
    // under the scrub's 24-character token rule.
    expect(report).toMatch(
      new RegExp(
        `^IMAGE_TAG=${S0} compose -p nesto -f docker-compose\\.prod\\.yml -f deploy/home/docker-compose\\.home\\.yml `,
      ),
    );
    expect(report.endsWith(' staging deploy failed: 111111111111 at deploy')).toBe(true);
    expect(report).toContain('http://127.0.0.1:3000/api/internal/error-events');
    expect(report).toContain('process.env.INTERNAL_API_TOKEN');
    expect(report).toContain('staging_deploy');
    expect(report).not.toMatch(/ -e INTERNAL_API_TOKEN| --env /);
    expect(`${r.out}${box.read(box.files.dockerLog)}${pullLog()}`).not.toContain(token);
    expect(pullLog()).toContain('pull: reported the failure to the system screen');
    // The timer repeats every 3 minutes with the same pointer: nothing is posted again.
    expect(box.run('nesto-pull', [], { FAKE_FAIL: 'migrate' }).code).toBe(0);
    expect(reports()).toHaveLength(1);
  });

  it('a failed smoke test posts the event at smoke, after the rollback', () => {
    box.registry(registryFor(S1, [S0, S1], { smoke: { '/cart': 502 } }));
    expect(box.run('nesto-pull').code).toBe(1);
    const [report, ...more] = reports();
    expect(more).toEqual([]);
    expect(report).toMatch(new RegExp(`^IMAGE_TAG=${S0} `));
    expect(report.endsWith(' staging deploy failed: 111111111111 at smoke')).toBe(true);
    const seq = box.lines(box.files.seqLog);
    expect(seq.findIndex((l) => l.includes(' exec -T api node '))).toBeGreaterThan(
      seq.lastIndexOf(`git checkout ${S0}`),
    );
  });

  it('a failed smoke test whose rollback also fails still posts the event once and logs it', () => {
    const reg = registryFor(S1, [S0, S1], { smoke: { '/cart': 502 } });
    box.registry(reg);
    // rollback.sh cannot bring S0 back up.
    const r = box.run('nesto-pull', [], { FAKE_FAIL: 'up', FAKE_FAIL_TAG: S0 });
    expect(r.code).toBe(1);
    const log = pullLog();
    expect(log).toContain(`deploy: rollback to ${S0} FAILED; check the services by hand`);
    expect(box.state('failed-digests')).toBe(pointer(reg));
    const [report, ...more] = reports();
    expect(more).toEqual([]);
    expect(report.endsWith(' staging deploy failed: 111111111111 at smoke')).toBe(true);
    // Through whatever state/current names after the failed rollback.
    expect(report).toMatch(new RegExp(`^IMAGE_TAG=${box.state('current')} `));
    expect(log.indexOf('pull: reported the failure to the system screen')).toBeGreaterThan(
      log.indexOf(`rollback to ${S0} FAILED`),
    );
    expect(box.run('nesto-pull', [], { FAKE_FAIL: 'up', FAKE_FAIL_TAG: S0 }).code).toBe(0);
    expect(reports()).toHaveLength(1);
  });

  it('a refusal, an unreadable pointer or a failed pull posts nothing', () => {
    box.onMain(S0);
    box.registry(registryFor(S1, [S1]));
    expect(box.run('nesto-pull').code).toBe(1);
    box.registry({ repos: {} });
    expect(box.run('nesto-pull').code).toBe(0);
    box.onMain(S0, S1);
    box.registry(registryFor(S1, [S0, S1]));
    expect(box.run('nesto-pull', [], { FAKE_FAIL: 'pull' }).code).toBe(1);
    expect(reports()).toEqual([]);
  });

  it('a failed post is logged and the run still exits 1', () => {
    const reg = registryFor(S1, [S0, S1]);
    box.registry(reg);
    const r = box.run('nesto-pull', [], { FAKE_FAIL: 'migrate', FAKE_REPORT_FAIL: '1' });
    expect(r.code).toBe(1);
    expect(reports()).toHaveLength(1);
    expect(pullLog()).toContain('pull: could not report the failure to the system screen');
    expect(pullLog()).not.toContain('pull: reported the failure');
    expect(box.state('failed-digests')).toBe(pointer(reg));
  });

  it('a smoke failure on a redeploy of the running sha does not roll back or mark it failed', () => {
    box.setState('previous', H(9));
    box.registry(registryFor(S0, [S0], { smoke: { '/cart': 502 } }));
    const r = box.run('nesto-staging', ['deploy', S0]);
    expect(r.code).toBe(2);
    expect(pullLog()).toContain(`smoke failed on ${S0}, which is the running version`);
    expect(pullLog()).not.toContain('rolling back');
    expect(box.lines(box.files.seqLog).some((l) => l.includes('rollback'))).toBe(false);
    expect([box.state('current'), box.state('previous')]).toEqual([S0, H(9)]);
    expect(box.state('failed-shas')).toBeNull();
  });

  it('nesto-staging rollback checks the previous sha out before its rollback.sh', () => {
    box.setState('current', S1);
    box.setState('previous', S0);
    box.registry(registryFor(S1, [S0, S1]));
    const r = box.run('nesto-staging', ['rollback']);
    expect(r.code, r.out).toBe(0);
    const seq = box.lines(box.files.seqLog);
    const checkout = seq.indexOf(`git checkout ${S0}`);
    expect(checkout).toBeGreaterThanOrEqual(0);
    expect(seq.findIndex((l) => l.startsWith(`docker IMAGE_TAG=${S0} `) && l.includes(' up '))).toBeGreaterThan(
      checkout,
    );
    expect([box.state('current'), box.state('previous')]).toEqual([S0, S1]);
    expect(box.read(`${box.app}/.fake-head`).trim()).toBe(S0);
  });

  it('a smoke failure keeps the earlier previous and prunes the failed images', () => {
    box.setState('previous', H(9));
    writeFileSync(box.files.images, [H(9), S0, S1].map((s) => `${s}\n`).join(''));
    box.registry(registryFor(S1, [S0, S1], { smoke: { '/cart': 502 } }));
    expect(box.run('nesto-pull').code).toBe(1);
    expect([box.state('current'), box.state('previous')]).toEqual([S0, H(9)]);
    const removed = docker()
      .filter((l) => l.includes(' image rm '))
      .map((l) => l.replace(/^.* image rm /, ''));
    for (const repo of ['nesto-app', 'nesto-caddy', 'nesto-backup']) {
      expect(removed).toContain(`${repo}:${S1}`);
      for (const kept of [S0, H(9)]) expect(removed).not.toContain(`${repo}:${kept}`);
    }
  });

  it('nesto-staging rollback refuses a sha recorded as failed unless --force', () => {
    box.setState('current', S1);
    box.setState('previous', S0);
    box.setState('failed-shas', S0);
    box.registry(registryFor(S1, [S0, S1]));
    const refused = box.run('nesto-staging', ['rollback']);
    expect(refused.code).toBe(1);
    expect(pullLog()).toContain(`previous version ${S0} is recorded as failed; refused`);
    expect(docker().some((l) => l.includes(' up '))).toBe(false);
    expect(box.run('nesto-staging', ['rollback', S0]).code).toBe(1);
    expect(pullLog()).toContain(`rollback: ${S0} is recorded as failed; refused`);
    const forced = box.run('nesto-staging', ['rollback', '--force']);
    expect(forced.code, forced.out).toBe(0);
    expect([box.state('current'), box.state('previous')]).toEqual([S0, S1]);
  });

  it('before the first deploy the puller only waits, and logs it once', () => {
    box.clearState('current');
    box.registry(registryFor(S1, [S1]));
    expect(box.run('nesto-pull').code).toBe(0);
    expect(box.run('nesto-pull').code).toBe(0);
    expect(docker()).toEqual([]);
    expect(box.lines(box.files.curlLog)).toEqual([]);
    expect(pullLog().split('no version deployed yet').length - 1).toBe(1);
  });

  it('an unreadable pointer is a warning logged once per outage, exit 0', () => {
    box.registry({ repos: {} });
    expect(box.run('nesto-pull').code).toBe(0);
    expect(box.run('nesto-pull').code).toBe(0);
    expect(pullLog().split('cannot read the :staging pointer').length - 1).toBe(1);
    // Readable again, then unreadable again: a new outage is logged again.
    const reg = registryFor(S0, [S0]);
    box.registry(reg);
    box.setState('last-seen', pointer(reg));
    expect(box.run('nesto-pull').code).toBe(0);
    box.registry({ repos: {} });
    expect(box.run('nesto-pull').code).toBe(0);
    expect(pullLog().split('cannot read the :staging pointer').length - 1).toBe(2);
    expect(box.state('current')).toBe(S0);
  });

  it('deploy --first skips the smoke test, then seed refuses a non-empty catalog', () => {
    box.clearState('current');
    box.registry(registryFor(S1, [S1], { smoke: { '/cart': 502 } }));
    const again = box.run('nesto-staging', ['deploy', S0, '--first']);
    expect(again.code, again.out).toBe(0);
    expect(box.state('current')).toBe(S0);
    expect(box.lines(box.files.nsenterLog)).toEqual([]);
    expect(again.out).toContain('next: nesto-staging seed, then nesto-staging smoke');
    // --first only once.
    expect(box.run('nesto-staging', ['deploy', S1, '--first']).code).toBe(1);
    expect(pullLog()).toContain('--first is only for the first deploy');
    // Seed: an empty catalog is seeded through the migrate container as development; a filled one is refused.
    const seeded = box.run('nesto-staging', ['seed']);
    expect(seeded.code, seeded.out).toBe(0);
    expect(
      docker().some((l) =>
        l.endsWith('run --rm --no-deps -w /app/apps/api -e NODE_ENV=development migrate npx prisma db seed'),
      ),
    ).toBe(true);
    const runs = docker().filter((l) => l.includes(' prisma db seed')).length;
    const refused = box.run('nesto-staging', ['seed'], { FAKE_PRODUCT_COUNT: '27' });
    expect(refused.code).toBe(1);
    expect(pullLog()).toContain('seed: refused, the catalog is not empty (27 products)');
    expect(docker().filter((l) => l.includes(' prisma db seed')).length).toBe(runs);
  });

  it('failed digest is not retried until the pointer moves', () => {
    const reg = registryFor(S1, [S0, S1]);
    box.registry(reg);
    box.setState('failed-digests', pointer(reg));
    const again = box.run('nesto-pull');
    expect(again.code).toBe(0);
    expect(docker()).toEqual([]);
    // The pointer moves to S2: deployed.
    const moved = registryFor(S2, [S0, S1, S2]);
    box.registry(moved);
    const r = box.run('nesto-pull');
    expect(r.code, r.out).toBe(0);
    expect(box.state('current')).toBe(S2);
    expect(box.state('last-seen')).toBe(pointer(moved));
  });

  it('pause file stops it', () => {
    box.registry(registryFor(S1, [S1]));
    box.setState('pause', '');
    const r = box.run('nesto-pull');
    expect(r.code).toBe(0);
    expect(box.lines(box.files.curlLog)).toEqual([]);
    expect(docker()).toEqual([]);
  });

  it('second run waits on the lock', async () => {
    const reg = registryFor(S1, [S0, S1]);
    box.registry(reg);
    const first = box.start('nesto-pull', [], { FAKE_DOCKER_SLOW: '3' });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const second = box.start('nesto-pull');
    const [a, b] = await Promise.all([first, second]);
    expect(a.code, a.out).toBe(0);
    // The second run waited, then found the digest already handled.
    expect(b.code, b.out).toBe(0);
    expect(docker().filter((l) => l.includes(' pull --quiet '))).toHaveLength(3);
    expect(box.state('current')).toBe(S1);

    // With a short wait it gives up instead.
    box.registry(registryFor(S2, [S0, S1, S2]));
    const slow = box.start('nesto-pull', [], { FAKE_DOCKER_SLOW: '4' });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const impatient = box.run('nesto-pull', [], { NESTO_LOCK_WAIT: '1' });
    expect(impatient.code).toBe(1);
    expect(impatient.out).toContain('still holds the lock');
    expect((await slow).code).toBe(0);
  });

  it('prune keeps current, previous and the last three', () => {
    box.registry(registryFor(S1, [S0, S1]));
    writeFileSync(`${box.nestoRoot}/state/history`, [H(3), H(4), H(5), H(6), S0].map((s) => `${s}\n`).join(''));
    writeFileSync(box.files.images, [H(3), H(4), H(5), H(6), S0, S1, H(7), 'latest'].map((s) => `${s}\n`).join(''));
    const r = box.run('nesto-pull');
    expect(r.code, r.out).toBe(0);
    const removed = docker()
      .filter((l) => l.includes(' image rm '))
      .map((l) => l.replace(/^.* image rm /, ''));
    // Kept: current S1, previous S0 and the last three deployed (H6, S0, S1).
    for (const repo of ['nesto-app', 'nesto-caddy', 'nesto-backup']) {
      for (const gone of [H(3), H(4), H(5), H(7)]) expect(removed).toContain(`${repo}:${gone}`);
      for (const kept of [H(6), S0, S1]) expect(removed).not.toContain(`${repo}:${kept}`);
    }
    expect(removed.some((t) => t.endsWith(':latest'))).toBe(false);
    expect(docker()).toContain('IMAGE_TAG= image prune -f --filter label=org.opencontainers.image.revision');
  });

  it('log holds no secret', () => {
    box.registry(registryFor(S1, [S0, S1], { smoke: { '/cart': 502 } }));
    const failed = box.run('nesto-pull');
    box.registry(registryFor(S2, [S0, S1, S2]));
    const ok = box.run('nesto-pull');
    expect(ok.code, ok.out).toBe(0);
    const everything = [
      failed.out,
      ok.out,
      pullLog(),
      box.read(box.files.dockerLog),
      box.read(box.files.gitLog),
      box.read(box.files.nsenterLog),
      // argv of every curl call (stdin is never logged)
      box
        .lines(box.files.curlLog)
        .map((l) => JSON.parse(l).argv.join(' '))
        .join('\n'),
    ].join('\n');
    for (const secret of Object.values(SECRETS)) expect(everything).not.toContain(secret);
    expect(readFileSync(`${box.nestoRoot}/log/pull.log`, 'utf8')).toMatch(/pull: done, running 2{39}c/);
  });
});

// 9d-2 Task 11 (owner's choice A): after a successful deploy the puller installs the helpers of the deployed sha into
// /opt/nesto/bin, only when every changed file passes its check; systemd units and setup-wsl.sh changes are never
// self-applied (a warning and state/setup-needed instead).
describe.skipIf(!hasBash)('nesto-pull helper self-update', { timeout: 300_000 }, () => {
  const HELPERS = ['nesto-lib.sh', 'nesto-pull', 'nesto-staging', 'nesto-env', 'nesto-restore', 'nesto-keepalive'];
  const SETUP = ['setup-wsl.sh', 'nesto-pull.service', 'nesto-pull.timer'];
  const binOf = (f) => `${box.nestoRoot}/bin/${f}`;
  const appOf = (f) => `${box.app}/deploy/home/${f}`;
  const repoFile = (f) => readFileSync(new URL(`../deploy/home/${f}`, import.meta.url), 'utf8');
  const reports = () => docker().filter((l) => l.includes(' exec -T api node '));

  /** The box runs today's helpers and the checkout of the deployed sha carries the same files, unless changed. */
  function seed(changed = {}) {
    mkdirSync(`${box.nestoRoot}/bin`, { recursive: true });
    for (const f of [...HELPERS, ...SETUP]) {
      const text = repoFile(f);
      if (HELPERS.includes(f)) writeFileSync(binOf(f), text);
      writeFileSync(appOf(f), changed[f] ?? text);
    }
    // setup-wsl.sh last ran on today's files.
    const hash = box.run('nesto-pull', ['setup-hash'], { NESTO_SETUP_DIR: `${root}/deploy/home` }).stdout.trim();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    box.setState('setup-applied', hash);
  }
  const deployS1 = (extra = {}) => {
    box.registry(registryFor(S1, [S0, S1]));
    return box.run('nesto-pull', [], extra);
  };

  it('unchanged helpers: nothing is installed and nothing is logged about them', () => {
    seed();
    const r = deployS1();
    expect(r.code, r.out).toBe(0);
    expect(box.state('current')).toBe(S1);
    for (const f of HELPERS) expect(existsSync(`${binOf(f)}.prev`), f).toBe(false);
    expect(pullLog()).not.toMatch(/helpers|setup-wsl/);
    expect(box.state('setup-needed')).toBeNull();
  });

  it('a changed helper is installed after the deploy, the old copy kept as .prev', () => {
    const newer = `${repoFile('nesto-staging')}\n# newer\n`;
    seed({ 'nesto-staging': newer });
    const r = deployS1();
    expect(r.code, r.out).toBe(0);
    expect(box.read(binOf('nesto-staging'))).toBe(newer);
    expect(box.read(`${binOf('nesto-staging')}.prev`)).toBe(repoFile('nesto-staging'));
    expect(pullLog()).toContain(`pull: helpers updated from ${S1.slice(0, 12)}: nesto-staging`);
    expect(box.state('helpers-from')).toBe(S1);
    expect(reports()).toEqual([]);
    // Not after the deploy's own log line "done": the deploy is finished first.
    expect(pullLog().indexOf('pull: helpers updated')).toBeGreaterThan(pullLog().indexOf(`pull: done, running ${S1}`));
  });

  it('a changed helper that fails its syntax check installs nothing and posts one event', () => {
    const newer = `${repoFile('nesto-staging')}\n# newer\n`;
    seed({ 'nesto-staging': newer, 'nesto-env': `${repoFile('nesto-env')}\nif then fi\n` });
    const r = deployS1();
    expect(r.code, r.out).toBe(0);
    expect(box.state('current')).toBe(S1);
    // All or nothing: the good change waits too.
    expect(box.read(binOf('nesto-staging'))).toBe(repoFile('nesto-staging'));
    expect(box.read(binOf('nesto-env'))).toBe(repoFile('nesto-env'));
    expect(existsSync(`${binOf('nesto-env')}.prev`)).toBe(false);
    expect(pullLog()).toContain(`pull: helpers NOT updated from ${S1.slice(0, 12)}: nesto-env failed its check`);
    const [report, ...more] = reports();
    expect(more).toEqual([]);
    expect(report.endsWith(` staging helpers not updated: ${S1.slice(0, 12)}`)).toBe(true);
    expect(box.state('helpers-from')).toBeNull();
  });

  it('a new nesto-pull whose self-test fails installs nothing', () => {
    // A library that loads but lacks what the puller needs.
    seed({
      'nesto-pull': `${repoFile('nesto-pull')}\n# newer\n`,
      'nesto-lib.sh': repoFile('nesto-lib.sh').replace(/^nesto_deploy_sha\(\) \{/m, 'nesto_deploy_sha_gone() {'),
    });
    const r = deployS1();
    expect(r.code, r.out).toBe(0);
    expect(box.read(binOf('nesto-pull'))).toBe(repoFile('nesto-pull'));
    expect(box.read(binOf('nesto-lib.sh'))).toBe(repoFile('nesto-lib.sh'));
    expect(pullLog()).toContain('failed its check');
    expect(reports()).toHaveLength(1);
  });

  it('a failed deploy never touches the helpers', () => {
    seed({ 'nesto-staging': `${repoFile('nesto-staging')}\n# newer\n` });
    const r = deployS1({ FAKE_FAIL: 'migrate' });
    expect(r.code).toBe(1);
    expect(box.read(binOf('nesto-staging'))).toBe(repoFile('nesto-staging'));
    expect(pullLog()).not.toContain('helpers');
  });

  it('a changed systemd unit or setup-wsl.sh is never applied: a warning, state/setup-needed and a status line', () => {
    seed({ 'nesto-pull.timer': `${repoFile('nesto-pull.timer')}\n# newer\n` });
    const r = deployS1();
    expect(r.code, r.out).toBe(0);
    expect(pullLog()).toContain(
      `pull: warning: setup-wsl.sh files changed in ${S1.slice(0, 12)}; run bash /opt/nesto/app/deploy/home/setup-wsl.sh`,
    );
    expect(box.state('setup-needed')).toBe(S1);
    const status = box.run('nesto-staging', ['status']);
    expect(status.stdout).toContain(`setup:     setup-wsl.sh needed (deploy/home changed in ${S1.slice(0, 12)})`);
  });

  it('the setup warning clears once setup-wsl.sh has run on the new files', () => {
    seed({ 'nesto-pull.timer': `${repoFile('nesto-pull.timer')}\n# newer\n` });
    expect(deployS1().code).toBe(0);
    // setup-wsl.sh writes state/setup-applied from the files it installed.
    const now = box.run('nesto-pull', ['setup-hash'], { NESTO_SETUP_DIR: `${box.app}/deploy/home` }).stdout.trim();
    box.setState('setup-applied', now);
    const status = box.run('nesto-staging', ['status']);
    expect(status.stdout).not.toContain('setup-wsl.sh needed');
  });
});
