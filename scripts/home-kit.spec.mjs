import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { SECRETS, hasBash, root, sandbox } from './fixtures/home-sandbox.mjs';

// Spec 9c.1 (decision 113, Review Focus 1, 5, 6): the home staging kit in deploy/home/, run against a fake root and
// fake apt / systemctl / docker / git / curl on PATH. The merged compose config comes from `docker compose config`
// when Docker is installed (it creates nothing), otherwise from a YAML parse of both files.
if (!hasBash) console.warn('home-kit.spec: bash not found on PATH, specs skipped');

const PROD = join(root, 'docker-compose.prod.yml');
const OVERLAY = join(root, 'deploy/home/docker-compose.home.yml');
const hasCompose = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0;
const AGE = `age1${'q'.repeat(58)}`;
const HASH = '$2y$12$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0';
const FAKE_HTPASSWD = `#!/usr/bin/env bash
# Fake htpasswd -niBC <cost> <user>: reads the password on stdin, prints user:<a fixed bcrypt-shaped hash>.
IFS= read -r pw
[[ -n "$pw" ]] || exit 1
echo "\${@: -1}:${HASH.replaceAll('$', '\\$')}"
`;

let box;
beforeEach(() => {
  box = sandbox();
  // Executable, or Linux skips it on PATH and runs a real htpasswd (the CI runner has apache2-utils).
  writeFileSync(`${box.bin}/htpasswd`, FAKE_HTPASSWD, { mode: 0o755 });
});

const envFile = () => `${box.nestoRoot}/env/staging.env`;
const envText = () => readFileSync(envFile(), 'utf8');
/** A complete staging env file: init, then the owner's set steps. */
function initFull() {
  rmSync(envFile(), { force: true }); // the sandbox's small sentinel file
  rmSync(`${box.nestoRoot}/env/caddy-ca`, { recursive: true, force: true }); // and its fake staging root
  const init = box.run('nesto-env', ['init', 'staging']);
  expect(init.code, init.out).toBe(0);
  for (const [name, value] of [
    ['CLOUDFLARED_TOKEN', SECRETS.tunnel],
    ['BACKUP_AGE_RECIPIENT', AGE],
  ]) {
    const set = box.run('nesto-env', ['set', name, '--stdin'], {}, `${value}\n`);
    expect(set.code, set.out).toBe(0);
  }
  const auth = box.run(
    'nesto-env',
    ['set-staging-auth', '--stdin'],
    {},
    `stg-user\n${SECRETS.password}\n${SECRETS.password}\n`,
  );
  expect(auth.code, auth.out).toBe(0);
  return init;
}

/** The merged compose config as an object (docker compose config, or a YAML parse of both files). */
async function merged(env) {
  if (hasCompose) {
    const r = spawnSync(
      'docker',
      ['compose', '-p', 'nesto', '-f', PROD, '-f', OVERLAY, '--env-file', env, 'config', '--format', 'json'],
      { encoding: 'utf8', env: { ...process.env, IMAGE_TAG: 'f'.repeat(40) } },
    );
    expect(r.status, r.stderr).toBe(0);
    return { config: JSON.parse(r.stdout), raw: r.stdout };
  }
  const yaml = await import('js-yaml');
  const schema = yaml.DEFAULT_SCHEMA.extend([
    new yaml.Type('!reset', { kind: 'sequence', construct: () => ({ reset: true }) }),
  ]);
  const [base, overlay] = [PROD, OVERLAY].map((f) => yaml.load(readFileSync(f, 'utf8'), { schema }));
  const config = structuredClone(base);
  // Service networks as a map (Compose's normal form), merged over the files like Compose does.
  const nets = (value) => (Array.isArray(value) ? Object.fromEntries(value.map((n) => [n, null])) : (value ?? {}));
  for (const svc of Object.values(config.services)) if (svc.networks) svc.networks = nets(svc.networks);
  for (const [name, svc] of Object.entries(overlay.services)) {
    const into = (config.services[name] ??= {});
    for (const [key, value] of Object.entries(svc)) {
      if (value && value.reset) delete into[key];
      else if (key === 'environment') into.environment = { ...into.environment, ...value };
      else if (key === 'networks') into.networks = { ...nets(into.networks), ...nets(value) };
      else into[key] = value;
    }
  }
  config.networks = { ...config.networks, ...overlay.networks };
  return { config, raw: null };
}

describe.skipIf(!hasBash)('home staging kit', { timeout: 300_000 }, () => {
  it('overlay publishes no caddy port (no service publishes any, caddy has no network_mode)', async () => {
    initFull();
    const { config } = await merged(envFile());
    expect(config.services.caddy.ports ?? []).toEqual([]);
    for (const [name, svc] of Object.entries(config.services)) {
      expect(svc.ports ?? [], name).toEqual([]);
      expect(svc.network_mode, name).toBeUndefined();
    }
    expect(config.services.caddy.environment.CADDY_TLS).toBe('internal');
    expect(config.services.caddy.environment.CADDY_GLOBAL_OPTIONS).toBe('skip_install_trust');
    expect(config.services.caddy.environment.S3_PUBLIC_UPSTREAM).toBe('http://minio:9000');
    for (const svc of ['api', 'backup']) expect(config.services[svc].environment.S3_ENDPOINT).toBe('http://minio:9000');
    expect(config.services.backup.environment.BACKUP_S3_ENDPOINT).toBe('http://minio:9000');
    // The edge subnet is unchanged (the overlay leaves edge alone).
    expect(config.networks.edge.ipam.config).toEqual([{ subnet: '172.31.240.0/24' }]);
    // The env check accepts the overlay and the generated env file in tunnel mode.
    const check = spawnSync(
      'node',
      [join(root, 'deploy/check-env.mjs'), envFile(), PROD, join(root, 'deploy/cloudflare-ips.txt'), OVERLAY],
      { encoding: 'utf8' },
    );
    expect(check.status, check.stderr).toBe(0);
  });

  it('cloudflared has the fixed address and no capabilities', async () => {
    initFull();
    const { config } = await merged(envFile());
    const cf = config.services.cloudflared;
    expect(cf.image).toMatch(/^cloudflare\/cloudflared:\d{4}\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
    expect(cf.command).toEqual(['tunnel', '--no-autoupdate', 'run']);
    // Its own network with Caddy only: never on edge (api, web, MinIO), not on internal.
    expect(cf.networks.tunnel.ipv4_address).toBe('172.31.241.250');
    expect(Object.keys(cf.networks)).toEqual(['tunnel']);
    expect(Object.keys(config.services.caddy.networks).sort()).toEqual(['edge', 'tunnel']);
    const onTunnel = Object.entries(config.services)
      .filter(([, svc]) => svc.networks && Object.keys(svc.networks).includes('tunnel'))
      .map(([name]) => name)
      .sort();
    expect(onTunnel).toEqual(['caddy', 'cloudflared']);
    const tunnelNet = config.networks.tunnel.ipam.config[0];
    expect(tunnelNet).toMatchObject({ subnet: '172.31.241.0/24', ip_range: '172.31.241.0/25' });
    expect(config.networks.edge.ipam.config[0].subnet).toBe('172.31.240.0/24');
    expect(cf.cap_drop).toEqual(['ALL']);
    expect(cf.cap_add).toBeUndefined();
    expect(cf.read_only).toBe(true);
    expect(cf.security_opt).toEqual(['no-new-privileges:true']);
    expect(cf.restart).toBe('unless-stopped');
    // The image's own user (never root), and only the staging root's public certificate: no Caddy volume, no key.
    expect(cf.user).toBeUndefined();
    const mounts = (service) =>
      (service.volumes ?? []).map((v) =>
        typeof v === 'string' ? v : `${v.source}:${v.target}:${v.read_only ? 'ro' : 'rw'}`,
      );
    expect(mounts(cf)).toEqual(['/opt/nesto/env/caddy-ca/root.crt:/etc/nesto-ca/root.crt:ro']);
    expect(cf.volumes[0].bind?.create_host_path).toBe(false);
    // The key goes to caddy only, read-only, next to the certificate (pki-internal.caddy reads /etc/nesto-ca).
    const caddy = config.services.caddy;
    expect(mounts(caddy)).toEqual(
      expect.arrayContaining([
        '/opt/nesto/env/caddy-ca/root.crt:/etc/nesto-ca/root.crt:ro',
        '/opt/nesto/env/caddy-ca/root.key:/etc/nesto-ca/root.key:ro',
      ]),
    );
    const keyMounts = Object.entries(config.services).filter(([, svc]) =>
      mounts(svc).some((m) => m.includes('root.key')),
    );
    expect(keyMounts.map(([name]) => name)).toEqual(['caddy']);
    expect(caddy.environment.CADDY_TLS).toBe('internal');
  });

  it('nesto-env init never prints a secret, and refuses to overwrite', () => {
    const init = initFull();
    const text = envText();
    const secrets = [...text.matchAll(/^([A-Z0-9_]+)='?([^'\n]*)'?$/gm)]
      .filter(([, name]) => /PASSWORD|SECRET|KEY$|PEPPER|TOKEN|_URL$/.test(name))
      .map(([, , value]) => value)
      .filter((value) => value.length >= 20);
    expect(secrets.length).toBeGreaterThanOrEqual(15);
    for (const value of secrets) expect(init.out).not.toContain(value);
    // The 9a lengths and the fixed staging values.
    expect(text).toMatch(/^OTP_PEPPER=[A-Za-z0-9_-]{48}$/m);
    expect(text).toMatch(/^POSTGRES_PASSWORD=[A-Za-z0-9_-]{32}$/m);
    expect(text).toMatch(/^ORDER_TOKEN_KEY=[A-Za-z0-9+/]{43}=$/m);
    for (const line of [
      'APP_ENV=staging',
      'CADDY_ENV=staging',
      'CADDY_TLS=internal',
      'EDGE_MODE=tunnel',
      'SEO_INDEXING=false',
      'PAYMENT_PROVIDER=sandbox',
      'PAYMENT_SANDBOX_ALLOW_REMOTE=true',
      'EMAIL_PROVIDER=mock',
      'SITE_HOST=staging.hagaleryonline.co.il',
      'ADMIN_HOST=admin-staging.hagaleryonline.co.il',
      'TRUST_PROXY=172.31.240.0/24',
      'CF_TRUSTED_RANGES=172.31.241.250/32',
      'BACKUP_EXPECTED=true',
      'S3_PUBLIC_BUCKET=nesto-stg-media-public',
      'BACKUP_S3_BUCKET=nesto-stg-backups',
    ])
      expect(text.split('\n')).toContain(line);
    const again = box.run('nesto-env', ['init', 'staging']);
    expect(again.code).toBe(1);
    expect(again.out).toContain('refusing to overwrite');
    expect(envText()).toBe(text);
  });

  it('init makes the staging root: a CA certificate and its key, kept by init-ca, half a pair refused', () => {
    const init = initFull();
    const ca = `${box.nestoRoot}/env/caddy-ca`;
    const key = readFileSync(`${ca}/root.key`, 'utf8');
    const crt = readFileSync(`${ca}/root.crt`, 'utf8');
    expect(key).toMatch(/^-----BEGIN (EC )?PRIVATE KEY-----$/m);
    expect(crt).toMatch(/^-----BEGIN CERTIFICATE-----$/m);
    expect(init.out).toContain('/etc/nesto-ca/root.crt');
    expect(init.out).not.toContain(key.split('\n')[1]);
    const text = spawnSync('bash', ['-c', 'openssl x509 -noout -text -in "$1"', 'x509', `${ca}/root.crt`], {
      encoding: 'utf8',
    });
    expect(text.status, text.stderr).toBe(0);
    expect(text.stdout).toMatch(/CA:TRUE/);
    expect(text.stdout).toMatch(/Certificate Sign/);
    expect(text.stdout).toMatch(/prime256v1|P-256/);
    if (process.platform !== 'win32') {
      expect(spawnSync('stat', ['-c', '%a', `${ca}/root.key`], { encoding: 'utf8' }).stdout.trim()).toBe('600');
      expect(spawnSync('stat', ['-c', '%a', `${ca}/root.crt`], { encoding: 'utf8' }).stdout.trim()).toBe('644');
    }
    // init-ca again keeps the pair.
    const again = box.run('nesto-env', ['init-ca']);
    expect(again.code, again.out).toBe(0);
    expect(again.out).toContain('kept');
    expect(readFileSync(`${ca}/root.key`, 'utf8')).toBe(key);
    // Half a pair is refused, nothing written.
    rmSync(`${ca}/root.key`);
    const half = box.run('nesto-env', ['init-ca']);
    expect(half.code).toBe(1);
    expect(half.out).toContain('only half of the staging root');
    expect(existsSync(`${ca}/root.key`)).toBe(false);
    expect(readFileSync(`${ca}/root.crt`, 'utf8')).toBe(crt);
  });

  it('set reads without echo and replaces atomically', () => {
    initFull();
    const source = readFileSync(join(root, 'deploy/home/nesto-env'), 'utf8');
    expect(source).toMatch(/IFS= read -rs /);
    expect(source).not.toMatch(/set -x/);
    const value = 'sentinel-alert-target@example.test';
    const r = box.run('nesto-env', ['set', 'ALERT_EMAIL', '--stdin'], {}, `${value}\n`);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(value);
    expect(
      envText()
        .split('\n')
        .filter((l) => l.startsWith('ALERT_EMAIL=')),
    ).toEqual([`ALERT_EMAIL='${value}'`]);
    // A bad value changes nothing.
    const before = envText();
    expect(box.run('nesto-env', ['set', 'ALERT_EMAIL', '--stdin'], {}, "it's\n").code).toBe(1);
    expect(box.run('nesto-env', ['set', 'BACKUP_AGE_RECIPIENT', '--stdin'], {}, 'not-a-key\n').code).toBe(1);
    expect(box.run('nesto-env', ['set', 'lower'], {}, 'x\n').code).toBe(1);
    expect(envText()).toBe(before);
    // Without a terminal (ssh without -t: the local side would echo the typing) and without --stdin: refused.
    const noTty = box.run('nesto-env', ['set', 'ALERT_EMAIL'], {}, 'sentinel-other@example.test\n');
    expect(noTty.code).toBe(1);
    expect(noTty.out).toContain('no terminal: run it with ssh -t');
    const authNoTty = box.run(
      'nesto-env',
      ['set-staging-auth'],
      {},
      `stg-user\n${SECRETS.password}\n${SECRETS.password}\n`,
    );
    expect(authNoTty.code).toBe(1);
    expect(envText()).toBe(before);
  });

  it('set-staging-auth writes a hash Compose keeps intact and a root-only smoke login', async () => {
    initFull();
    expect(envText()).toContain(`STAGING_AUTH_HASH='${HASH}'`);
    expect(envText()).toContain(`STAGING_AUTH_USER='stg-user'`);
    expect(envText()).not.toContain(SECRETS.password);
    expect(readFileSync(`${box.nestoRoot}/env/smoke-auth`, 'utf8')).toBe(`user = "stg-user:${SECRETS.password}"\n`);
    const { config, raw } = await merged(envFile());
    // `compose config` prints the resolved value re-escaped (every `$` as `$$`, so its output can be read back);
    // the container gets single `$`. A value Compose had expanded would have lost the `$2y`, `$12` parts instead.
    const hash = config.services.caddy.environment.STAGING_AUTH_HASH;
    expect(raw ? hash.replaceAll('$$', '$') : hash).toBe(HASH);
    // Mismatched passwords change nothing.
    const before = envText();
    const r = box.run(
      'nesto-env',
      ['set-staging-auth'],
      {},
      `stg-user\n${SECRETS.password}\nsomething-else-entirely\n`,
    );
    expect(r.code).toBe(1);
    expect(envText()).toBe(before);
  });

  it('nesto-env check: names only, every required compose value, check-env in the image', () => {
    initFull();
    box.setState('current', 'e'.repeat(40));
    const r = box.run('nesto-env', ['check']);
    const docker = box.lines(box.files.dockerLog);
    const run = docker.find((l) => / run --rm -i /.test(l));
    expect(run).toContain(`nesto-app:${'e'.repeat(40)} node - /env /compose.yml /cloudflare-ips.txt /compose-2.yml`);
    expect(run).toContain('--network none');
    // Git Bash keeps 0644 whatever chmod says, so only the mode rule may fail here.
    if (process.platform !== 'win32') expect(r.code, r.out).toBe(0);
    else
      expect(r.out.replace(/- .*(staging\.env|root\.key|root\.crt): mode \d+, must be (600|644)\n/g, '')).not.toMatch(
        /^- /m,
      );
    // No image yet (before the first deploy): check-env.mjs is skipped and said so, not a problem.
    box.clearState('current');
    writeFileSync(box.files.dockerLog, '');
    const early = box.run('nesto-env', ['check']);
    expect(early.out).toContain('check-env.mjs skipped: no nesto-app image yet');
    expect(box.lines(box.files.dockerLog).some((l) => / run --rm -i /.test(l))).toBe(false);
    if (process.platform !== 'win32') expect(early.code, early.out).toBe(0);
    // A missing staging root is named.
    rmSync(`${box.nestoRoot}/env/caddy-ca`, { recursive: true, force: true });
    const noCa = box.run('nesto-env', ['check']);
    expect(noCa.code).toBe(1);
    expect(noCa.out).toMatch(/caddy-ca: the staging root is missing \(nesto-env init-ca\)/);
    // An empty required value is named.
    writeFileSync(envFile(), envText().replace(/^MINIO_ROOT_PASSWORD=.*$/m, 'MINIO_ROOT_PASSWORD='));
    const missing = box.run('nesto-env', ['check']);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain('- MINIO_ROOT_PASSWORD: required by the compose files but empty or missing');
    expect(missing.out).not.toContain(SECRETS.tunnel);
  });

  it('tunnel token only in the env file', async () => {
    initFull();
    box.setState('current', 'e'.repeat(40));
    const check = box.run('nesto-env', ['check']);
    expect(check.out).not.toContain(SECRETS.tunnel);
    expect(box.read(box.files.dockerLog)).not.toContain(SECRETS.tunnel);
    expect(envText()).toContain(`CLOUDFLARED_TOKEN='${SECRETS.tunnel}'`);
    const overlay = readFileSync(OVERLAY, 'utf8');
    expect(overlay).not.toContain(SECRETS.tunnel);
    expect(overlay).toMatch(/^ {6}TUNNEL_TOKEN: \$\{CLOUDFLARED_TOKEN:\?CLOUDFLARED_TOKEN is required\}$/m);
    // `docker compose config` interpolates: the token appears once, as cloudflared's own environment, nowhere else.
    const { config, raw } = await merged(envFile());
    expect(config.services.cloudflared.environment.TUNNEL_TOKEN).toBe(SECRETS.tunnel);
    for (const [name, svc] of Object.entries(config.services))
      if (name !== 'cloudflared') expect(JSON.stringify(svc), name).not.toContain(SECRETS.tunnel);
    if (raw) expect(raw.split(SECRETS.tunnel).length - 1).toBe(1);
    // None of the helpers runs `compose config` (which would print it).
    for (const f of ['nesto-pull', 'nesto-staging', 'nesto-env', 'nesto-restore', 'nesto-lib.sh'])
      expect(readFileSync(join(root, 'deploy/home', f), 'utf8'), f).not.toMatch(/compose[^\n]*\sconfig\b/);
  });

  it('nesto-staging apply recreates one allowed service at the current tag, prints no env value', () => {
    initFull();
    const sha = 'e'.repeat(40);
    box.setState('current', sha);
    for (const svc of ['caddy', 'api', 'web']) {
      writeFileSync(box.files.dockerLog, '');
      const r = box.run('nesto-staging', ['apply', svc]);
      expect(r.code, r.out).toBe(0);
      const calls = box.lines(box.files.dockerLog);
      expect(calls.filter((l) => / up /.test(l))).toHaveLength(1);
      expect(calls.find((l) => / up /.test(l))).toMatch(new RegExp(` up -d --no-deps --force-recreate --wait ${svc}$`));
      for (const secret of Object.values(SECRETS)) expect(`${r.out}\n${calls.join('\n')}`).not.toContain(secret);
    }
    writeFileSync(box.files.dockerLog, '');
    for (const bad of [['postgres'], [], ['caddy', 'api'], ['minio']]) {
      expect(box.run('nesto-staging', ['apply', ...bad]).code, bad.join(' ')).toBe(2);
    }
    expect(box.lines(box.files.dockerLog)).toEqual([]);
    box.clearState('current');
    const none = box.run('nesto-staging', ['apply', 'caddy']);
    expect(none.code).toBe(1);
    expect(none.out).toContain('nothing deployed yet');
    expect(box.lines(box.files.dockerLog)).toEqual([]);
  });

  // 9d-1 minor: apply recreates a container, so it must not run while nesto-pull or another helper deploys.
  it('nesto-staging apply waits for the deploy lock and gives up without touching docker', async () => {
    initFull();
    box.setState('current', 'e'.repeat(40));
    writeFileSync(box.files.dockerLog, '');
    const holder = spawn('bash', ['-c', 'exec 9>"$NESTO_ROOT/state/.pull.lock"; flock 9; echo held; sleep 6'], {
      env: box.env,
    });
    const ended = new Promise((resolve) => holder.on('close', resolve));
    await new Promise((resolve) => holder.stdout.on('data', (d) => String(d).includes('held') && resolve()));
    const r = box.run('nesto-staging', ['apply', 'caddy'], { NESTO_LOCK_WAIT: '1' });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('still holds the lock');
    expect(box.lines(box.files.dockerLog).filter((l) => / up /.test(l))).toEqual([]);
    await ended;
  });

  describe('nesto-restore', () => {
    const identity = `# created: 2026-12-01\nAGE-SECRET-KEY-1SENTINELIDENTITY${'Q'.repeat(40)}\n`;
    const shm = () => `${box.dir}/shm`;
    beforeEach(() => {
      initFull();
      mkdirSync(shm());
      box.setState('current', 'e'.repeat(40));
    });

    it('restore identity in tmpfs removed on exit', () => {
      const r = box.run('nesto-restore', ['check'], { NESTO_SHM: shm() }, identity);
      expect(r.code, r.out).toBe(0);
      const restore = box.lines(box.files.dockerLog).find((l) => l.includes(' restore-db '));
      expect(restore).toMatch(/-v \S+\/shm\/nesto-restore-[A-Za-z0-9]+\/identity:\/run\/identity\.txt:ro/);
      expect(restore).toContain('identity=present');
      expect(restore).toContain('--object db/2026-12-01/nesto-2026-12-01T00:30:00.000Z.dump.age');
      expect(restore).toContain('-e RESTORE_ADMIN_DATABASE_URL -e RESTORE_RECORD_DATABASE_URL');
      expect(readdirSync(shm())).toEqual([]);
      const seen = `${r.out}\n${box.read(box.files.dockerLog)}\n${box.read(`${box.nestoRoot}/log/pull.log`)}`;
      expect(seen).not.toContain('SENTINELIDENTITY');
      for (const secret of Object.values(SECRETS)) expect(seen).not.toContain(secret);
      expect(seen).not.toMatch(/postgresql:\/\/postgres:/);
    });

    it('restore identity removed on a failing restore and a failing drill too', () => {
      const failed = box.run('nesto-restore', ['check'], { NESTO_SHM: shm(), FAKE_FAIL: 'restore' }, identity);
      expect(failed.code).toBe(1);
      expect(readdirSync(shm())).toEqual([]);
      writeFileSync(box.files.dockerLog, '');
      const drill = box.run('nesto-restore', ['drill'], { NESTO_SHM: shm(), FAKE_FAIL: 'restore' }, identity);
      expect(drill.code).toBe(1);
      expect(readdirSync(shm())).toEqual([]);
      const calls = box.lines(box.files.dockerLog);
      // api / web stopped, the restore failed, api / web brought back on the real database.
      expect(calls.findIndex((l) => l.endsWith(' stop api web'))).toBeLessThan(
        calls.findIndex((l) => l.includes(' restore-db ')),
      );
      expect(calls.at(-1)).toMatch(/ up -d --no-deps --wait --wait-timeout 120 api web$/);
      // No identity on stdin: refused before docker.
      writeFileSync(box.files.dockerLog, '');
      expect(box.run('nesto-restore', ['check'], { NESTO_SHM: shm() }, 'nothing\n').code).toBe(1);
      expect(box.lines(box.files.dockerLog)).toEqual([]);
      expect(readdirSync(shm())).toEqual([]);
    });

    it('media restores one prefix with the app keys by name, and refuses a prefix outside media/', () => {
      const r = box.run(
        'nesto-restore',
        ['media', '--prefix', 'media/public/products/27/'],
        { NESTO_SHM: shm() },
        identity,
      );
      expect(r.code, r.out).toBe(0);
      const call = box.lines(box.files.dockerLog).find((l) => l.includes(' restore-media '));
      expect(call).toContain('-e RESTORE_S3_ACCESS_KEY_ID -e RESTORE_S3_SECRET_ACCESS_KEY');
      expect(call).toContain('--identity /run/identity.txt --prefix media/public/products/27/');
      expect(readdirSync(shm())).toEqual([]);
      const seen = `${r.out}\n${box.read(box.files.dockerLog)}`;
      expect(seen).not.toContain('SENTINELIDENTITY');
      for (const secret of Object.values(SECRETS)) expect(seen).not.toContain(secret);
      writeFileSync(box.files.dockerLog, '');
      for (const bad of ['db/x', 'media/../x', 'media/other/x', 'media/public/../private/x']) {
        expect(box.run('nesto-restore', ['media', '--prefix', bad], { NESTO_SHM: shm() }, identity).code).toBe(2);
      }
      expect(box.run('nesto-restore', ['media'], { NESTO_SHM: shm() }, identity).code).toBe(2);
      expect(box.lines(box.files.dockerLog)).toEqual([]);
    });
  });

  describe('setup-wsl', () => {
    const SYS_FAKES = {
      id: '#!/usr/bin/env bash\necho 0\n',
      dpkg: `#!/usr/bin/env bash
if [[ "$1" == --print-architecture ]]; then echo amd64; exit 0; fi
grep -qxF "$2" "$FAKE_SYS/installed" 2>/dev/null
`,
      'apt-get': `#!/usr/bin/env bash
echo "apt-get $*" >> "$FAKE_SYS/calls"
if [[ "$1" == install ]]; then for p in "$@"; do [[ "$p" == -* || "$p" == install ]] || echo "$p" >> "$FAKE_SYS/installed"; done; fi
`,
      gpg: '#!/usr/bin/env bash\necho "fpr:::::::::9DC858229FC7DD38854AE2D88D81803C0EBFCD88:"\n',
      // `ip -4 -o route show`: WSL's NAT route, the default route and a Docker bridge on the edge subnet (not clashes),
      // plus whatever $FAKE_SYS/routes holds.
      ip: `#!/usr/bin/env bash
echo "default via 192.0.2.1 dev eth0 proto kernel"
echo "192.0.2.0/24 dev eth0 proto kernel scope link src 192.0.2.10"
echo "172.31.240.0/24 dev br-0123456789ab proto kernel scope link src 172.31.240.1"
cat "$FAKE_SYS/routes" 2>/dev/null || true
`,
      systemctl: `#!/usr/bin/env bash
echo "systemctl $*" >> "$FAKE_SYS/calls"
case "$1" in
  is-enabled) grep -qxF "$2" "$FAKE_SYS/enabled" 2>/dev/null ;;
  enable) for u in "$@"; do [[ "$u" == enable || "$u" == --now ]] || echo "$u" >> "$FAKE_SYS/enabled"; done ;;
esac
`,
    };

    it('setup-wsl is idempotent: a second run reports 0 changes', () => {
      const sys = `${box.dir}/sys`;
      mkdirSync(`${sys}/etc`, { recursive: true });
      mkdirSync(`${sys}/run/systemd/system`, { recursive: true });
      writeFileSync(`${sys}/etc/os-release`, 'NAME="Ubuntu"\nVERSION_ID="24.04"\n');
      for (const [name, text] of Object.entries(SYS_FAKES)) writeFileSync(`${box.bin}/${name}`, text, { mode: 0o755 });
      spawnSync('bash', ['-c', `chmod +x '${box.bin}'/*`]);
      const env = { SETUP_ROOT: sys, FAKE_SYS: box.dir, MSYS: 'winsymlinks:sys' };
      const first = box.run('setup-wsl.sh', [], env);
      expect(first.code, first.out).toBe(0);
      expect(first.out).toMatch(/setup-wsl: [1-9]\d* changes/);
      const wslConf = readFileSync(`${sys}/etc/wsl.conf`, 'utf8');
      expect(wslConf).toMatch(/^systemd=true$/m);
      expect(wslConf).toMatch(/^appendWindowsPath=false$/m);
      expect(wslConf).toMatch(/^\[interop\]\nenabled=false$/m);
      expect(wslConf).toMatch(/^options="[^"]*\bnoexec\b[^"]*"$/m);
      expect(JSON.parse(readFileSync(`${sys}/etc/docker/daemon.json`, 'utf8'))).toMatchObject({
        'data-root': '/var/lib/docker',
        'log-opts': { 'max-size': '10m', 'max-file': '5' },
      });
      expect(readFileSync(`${sys}/etc/apt/apt.conf.d/52nesto-unattended-upgrades`, 'utf8')).toContain(
        'Automatic-Reboot "false"',
      );
      for (const f of ['nesto-pull', 'nesto-staging', 'nesto-env', 'nesto-restore', 'nesto-keepalive', 'nesto-lib.sh'])
        expect(existsSync(`${sys}/opt/nesto/bin/${f}`), f).toBe(true);
      expect(readFileSync(`${sys}/etc/systemd/system/nesto-pull.timer`, 'utf8')).toMatch(/^OnUnitActiveSec=3min$/m);
      const logrotate = readFileSync(`${sys}/etc/logrotate.d/nesto`, 'utf8');
      expect(logrotate).toMatch(/^\/opt\/nesto\/log\/\*\.log \{$/m);
      expect(logrotate).toMatch(/^\s+rotate \d+$/m);
      expect(readFileSync(`${box.dir}/installed`, 'utf8')).toMatch(/^logrotate$/m);
      expect(readFileSync(`${box.dir}/enabled`, 'utf8')).toContain('nesto-pull.timer');
      // 9d-2 Task 11: what this run applied, the same value the puller computes (nesto_setup_hash).
      const applied = readFileSync(`${sys}/opt/nesto/state/setup-applied`, 'utf8').trim();
      const hash = box.run('nesto-pull', ['setup-hash'], { NESTO_SETUP_DIR: `${root}/deploy/home` }).stdout.trim();
      expect(applied).toMatch(/^[0-9a-f]{64}$/);
      expect(applied).toBe(hash);

      const second = box.run('setup-wsl.sh', [], env);
      expect(second.code, second.out).toBe(0);
      expect(second.out).toContain('setup-wsl: 0 changes');
      expect(second.out).not.toMatch(/^SET /m);
    });

    it('refuses a route that overlaps the edge or tunnel subnet', () => {
      const sys = `${box.dir}/sys`;
      mkdirSync(`${sys}/etc`, { recursive: true });
      mkdirSync(`${sys}/run/systemd/system`, { recursive: true });
      writeFileSync(`${sys}/etc/os-release`, 'VERSION_ID="24.04"\n');
      for (const [name, text] of Object.entries(SYS_FAKES)) writeFileSync(`${box.bin}/${name}`, text, { mode: 0o755 });
      spawnSync('bash', ['-c', `chmod +x '${box.bin}'/*`]);
      writeFileSync(`${box.dir}/routes`, '172.31.0.0/16 dev tun0 scope link\n');
      const r = box.run('setup-wsl.sh', [], { SETUP_ROOT: sys, FAKE_SYS: box.dir, MSYS: 'winsymlinks:sys' });
      expect(r.code).toBe(1);
      expect(r.out).toContain('the route 172.31.0.0/16 (dev tun0) overlaps 172.31.240.0/24');
      expect(r.out).toContain('overlaps 172.31.241.0/24');
      expect(r.out).not.toContain('br-0123456789ab');
      expect(existsSync(`${box.dir}/calls`)).toBe(false);
    });

    it('refuses a Docker key with another fingerprint', () => {
      const sys = `${box.dir}/sys`;
      mkdirSync(`${sys}/etc`, { recursive: true });
      mkdirSync(`${sys}/run/systemd/system`, { recursive: true });
      writeFileSync(`${sys}/etc/os-release`, 'VERSION_ID="24.04"\n');
      for (const [name, text] of Object.entries(SYS_FAKES)) writeFileSync(`${box.bin}/${name}`, text, { mode: 0o755 });
      writeFileSync(
        `${box.bin}/gpg`,
        '#!/usr/bin/env bash\necho "fpr:::::::::0000000000000000000000000000000000000000:"\n',
      );
      spawnSync('bash', ['-c', `chmod +x '${box.bin}'/*`]);
      const r = box.run('setup-wsl.sh', [], { SETUP_ROOT: sys, FAKE_SYS: box.dir, MSYS: 'winsymlinks:sys' });
      expect(r.code).toBe(1);
      expect(r.out).toContain('does not have the fingerprint');
      expect(existsSync(`${sys}/etc/apt/keyrings/docker.asc`)).toBe(false);
    });

    it('stops with a clear message while systemd is not running yet', () => {
      const sys = `${box.dir}/sys`;
      mkdirSync(`${sys}/etc`, { recursive: true });
      writeFileSync(`${sys}/etc/os-release`, 'VERSION_ID="24.04"\n');
      for (const [name, text] of Object.entries(SYS_FAKES)) writeFileSync(`${box.bin}/${name}`, text, { mode: 0o755 });
      spawnSync('bash', ['-c', `chmod +x '${box.bin}'/*`]);
      const r = box.run('setup-wsl.sh', [], { SETUP_ROOT: sys, FAKE_SYS: box.dir, MSYS: 'winsymlinks:sys' });
      expect(r.code).not.toBe(0);
      expect(r.out).toContain('wsl --terminate nesto');
      // wsl.conf was written (it turns systemd on); nothing after it ran.
      expect(readFileSync(`${sys}/etc/wsl.conf`, 'utf8')).toMatch(/^systemd=true$/m);
      expect(existsSync(`${box.dir}/calls`)).toBe(false);
    });
  });

  it('wslconfig keeps NAT networking', () => {
    const ps1 = readFileSync(join(root, 'deploy/home/setup-windows.ps1'), 'utf8');
    expect(ps1).toContain("'networkingMode=NAT'");
    expect(ps1).not.toMatch(/networkingMode=mirrored|portproxy/i);
    for (const line of ["'memory=6GB'", "'processors=4'", "'swap=2GB'", "'sparseVhd=true'"])
      expect(ps1).toContain(line);
    expect(ps1).toContain("'localhostForwarding=false'");
    expect(ps1).toContain("'--resize', '40GB'");
    // The distro is stopped only when the disk needs it, and the keepalive is started again at the end.
    // Only a missing cap stops the distro; a refused sparse flag alone never does. The resize needs the whole WSL VM
    // down (it keeps the VHD attached after the size check), so the keepalive is stopped and WSL shut down first.
    expect(ps1).toMatch(
      /if \(-not \$capped\) \{[\s\S]*?Stop-ScheduledTask -TaskName \$TaskName[\s\S]*?Invoke-Wsl @\('--shutdown'\)[\s\S]*?\$terminated = \$true/,
    );
    expect(ps1).not.toMatch(/Invoke-Wsl @\('--terminate', \$DistroName\)/);
    expect(ps1).not.toMatch(/-not \$capped -or -not \$isSparse/);
    // The keepalive task falls back to `sleep infinity` until setup-wsl.sh installs nesto-keepalive.
    expect(ps1).toContain('then exec /opt/nesto/bin/nesto-keepalive; fi; exec sleep infinity');
    expect(ps1).toContain('Start-ScheduledTask -TaskName $TaskName');
    // A WSL update or `wsl --shutdown` ends wsl.exe with a non-zero code, which Task Scheduler does not restart on:
    // the task also repeats every 5 minutes (IgnoreNew makes that a no-op while it runs), and a task without the
    // repeat is registered again.
    expect(ps1).toMatch(/<TimeTrigger>.*<Repetition><Interval>PT5M<\/Interval>/);
    expect(ps1).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>');
    expect(ps1).toMatch(/MSFT_TaskTimeTrigger' -and \$_\.Repetition\.Interval -eq 'PT5M'/);
    // A refused --set-sparse is information only; the unsafe override is never suggested.
    expect(ps1).not.toMatch(/allow-unsafe/i);
    expect(ps1).toMatch(/if \(\$LASTEXITCODE -eq 0\) \{ Write-Check OK 'administrators_authorized_keys ACL/);
    // The owner's key and address come in at run time; nothing personal is in the file.
    expect(ps1).toMatch(/\[string\] \$AuthorizedKey/);
    expect(ps1).toMatch(/Read-Host/);
    expect(ps1).not.toMatch(/\b(?:192\.168|10\.\d+|172\.\d+)\.\d+\.\d+\b/);
    expect(ps1).not.toMatch(/ssh-ed25519 AAAA[A-Za-z0-9+/]{20}/);
    // The keepalive task: password typed into Windows' own prompt only.
    expect(ps1).toContain('/RP *');
    expect(ps1).not.toMatch(/GetNetworkCredential|ConvertFrom-SecureString|-Password /);
    expect(ps1).toContain('/opt/nesto/bin/nesto-keepalive');
    // ASCII only (Windows PowerShell 5.1 reads a file without a BOM as ANSI).
    expect(
      [...ps1].map((ch) => ch.charCodeAt(0)).filter((c) => ![9, 10, 13].includes(c) && (c < 32 || c > 126)),
    ).toEqual([]);
  });

  it('shell files: LF, strict mode, no set -x', () => {
    for (const f of [
      'nesto-pull',
      'nesto-staging',
      'nesto-env',
      'nesto-restore',
      'nesto-keepalive',
      'setup-wsl.sh',
      'minio-staging-setup.sh',
    ]) {
      const text = readFileSync(join(root, 'deploy/home', f), 'utf8');
      expect(text, f).not.toContain('\r');
      expect(text, f).not.toMatch(/^\s*set -[a-z]*x/m);
      if (f !== 'minio-staging-setup.sh') expect(text, f).toMatch(/^set -euo pipefail$/m);
    }
  });

  // setup-wsl.sh links /usr/local/sbin/<helper> -> /opt/nesto/bin/<helper>; the library is only in /opt/nesto/bin.
  it.skipIf(!hasBash || process.platform === 'win32')('helpers find nesto-lib.sh through a symlink', () => {
    for (const f of ['nesto-pull', 'nesto-staging', 'nesto-env', 'nesto-restore']) {
      const text = readFileSync(join(root, 'deploy/home', f), 'utf8');
      expect(text, f).toContain('bin_dir="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"');
      const link = join(box.dir, `link-${f}`);
      spawnSync('ln', ['-sfn', join(root, 'deploy/home', f), link]);
      const r = spawnSync('bash', [link, '--no-such-option'], { encoding: 'utf8', env: { ...process.env } });
      expect(`${r.stdout}${r.stderr}`, f).not.toMatch(/nesto-lib\.sh: No such file/);
    }
  });
});
