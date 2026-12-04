import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { digestOf } from './fixtures/fake-registry.mjs';
import { SECRETS, hasBash, sandbox } from './fixtures/home-sandbox.mjs';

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
    expect(docker().some((l) => l.includes(' compose '))).toBe(false);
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
    expect([box.state('current'), box.state('previous')]).toEqual([S0, S1]);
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
