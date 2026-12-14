// Starts the local a11y stack from the production builds (run `npm run build` first): the API, the storefront SSR
// server and the admin, each a plain `node` process on its own port, against DATABASE_URL (a separate database,
// migrated and seeded). Mock providers and the payment sandbox only; NODE_ENV stays development so the mocks and the
// dev message viewer run. Writes the PIDs to e2e/.stack/pids.json for stop-stack.mjs, logs to e2e/.stack/*.log.
// Cross-platform (Windows and the Linux CI runner).
//
//   DATABASE_URL=postgresql://…/hagalery_a11y node e2e/stack/start-stack.mjs
//   env: A11Y_API_PORT (3100), A11Y_STORE_PORT (4400), A11Y_ADMIN_PORT (4401)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkA11yDatabaseUrl } from '../support/target.mjs';

const repo = join(import.meta.dirname, '../..');
const stateDir = join(repo, 'e2e/.stack');
const pidsFile = join(stateDir, 'pids.json');
const WAIT_MS = 90_000;

const apiPort = Number(process.env.A11Y_API_PORT || 3100);
const storePort = Number(process.env.A11Y_STORE_PORT || 4400);
const adminPort = Number(process.env.A11Y_ADMIN_PORT || 4401);
const databaseUrl = process.env.DATABASE_URL;

function fail(message) {
  console.error(`start-stack: ${message}`);
  process.exit(1);
}

const dbProblem = checkA11yDatabaseUrl(databaseUrl);
if (dbProblem) fail(dbProblem);
if (existsSync(pidsFile)) fail(`${pidsFile} exists: run node e2e/stack/stop-stack.mjs first`);
for (const [name, path] of [
  ['API', 'apps/api/dist/main.js'],
  ['storefront', 'apps/storefront/dist/storefront/server/server.mjs'],
  ['admin', 'apps/admin/dist/admin/browser/index.html'],
]) {
  if (!existsSync(join(repo, path))) fail(`the ${name} build is missing (${path}): run npm run build`);
}

/** True when nothing listens on the port (checked by listening on it for a moment). */
const isFree = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, () => server.close(() => resolve(true)));
  });
for (const port of [apiPort, storePort, adminPort]) {
  if (!(await isFree(port))) fail(`port ${port} is taken; nothing was started`);
}

const apiUrl = `http://localhost:${apiPort}`;
const storeUrl = `http://localhost:${storePort}`;
const adminUrl = `http://localhost:${adminPort}`;
const mediaDir = mkdtempSync(join(tmpdir(), 'nesto-a11y-media-'));
mkdirSync(stateDir, { recursive: true });

const RELAXED = '100000';
const apiEnv = {
  ...process.env,
  NODE_ENV: 'development',
  API_PORT: String(apiPort),
  DATABASE_URL: databaseUrl,
  STOREFRONT_URL: storeUrl,
  SITE_URL: storeUrl,
  ADMIN_URL: adminUrl,
  API_INTERNAL_URL: apiUrl,
  COOKIE_SECURE: 'false',
  // A key of this run only: the a11y admin enrols its 2FA again on every run (global setup).
  TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY || randomBytes(32).toString('base64'),
  PAYMENT_PROVIDER: 'sandbox',
  SHIPPING_PROVIDER: 'manual',
  EMAIL_PROVIDER: 'mock',
  SMS_PROVIDER: 'mock',
  INVOICE_PROVIDER: 'mock',
  MARKETING_PROVIDER: 'mock',
  EMAIL_FROM: 'NESTO <no-reply@example.test>',
  SUPPORT_EMAIL: 'support@example.test',
  OUTBOX_WORKER: 'off',
  STORAGE_PROVIDER: 'local',
  MEDIA_DIR: mediaDir,
  // One browser IP for every page, project and setup step.
  AUTH_IP_ATTEMPT_LIMIT: '1000',
  ...Object.fromEntries(
    [
      'CHECKOUT',
      'RETRY',
      'SANDBOX',
      'COUPON',
      'CANCEL',
      'DELIVERY',
      'OTP',
      'SIGNIN',
      'ACCOUNT',
      'LOOKUP',
      'LOOKUP_NUMBER',
      'SUPPORT',
      'SUPPORT_ORDER',
      'NEWSLETTER',
      'NEWSLETTER_UNSUBSCRIBE',
    ].map((name) => [`THROTTLE_${name}_LIMIT`, RELAXED]),
  ),
};
// NG_ALLOWED_HOSTS: Angular's SSR answers 400 to any other Host header.
const webEnv = (port) => ({
  ...process.env,
  NODE_ENV: 'development',
  PORT: String(port),
  API_URL: apiUrl,
  NG_ALLOWED_HOSTS: 'localhost,127.0.0.1',
});

const started = {};
/** Every child is in pids.json as soon as it has a PID, so stop-stack can always reach it. */
const recordPids = () => writeFileSync(pidsFile, JSON.stringify({ ...started, mediaDir }, null, 2));
const spawnErrors = [];
function start(name, args, cwd, env) {
  const log = openSync(join(stateDir, `${name}.log`), 'w');
  let child;
  try {
    child = spawn(process.execPath, args, { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  } catch (error) {
    spawnErrors.push(`${name}: ${error.code ?? 'spawn failed'}`);
    return;
  }
  child.on('error', (error) => spawnErrors.push(`${name}: ${error.code ?? 'spawn failed'}`));
  child.unref();
  if (child.pid !== undefined) {
    started[name] = child.pid;
    recordPids();
  }
}

function stopStarted() {
  for (const pid of Object.values(started)) {
    try {
      process.kill(pid);
    } catch {
      // already gone
    }
  }
  rmSync(pidsFile, { force: true });
  rmSync(mediaDir, { recursive: true, force: true });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function ready(url, check = (res) => res.ok) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    return await check(res);
  } catch {
    return false;
  }
}

start('api', ['dist/main.js'], join(repo, 'apps/api'), apiEnv);
start('store', [join(repo, 'e2e/stack/store-server.mjs')], repo, { ...webEnv(storePort), SITE_URL: storeUrl });
start('admin', [join(repo, 'e2e/stack/admin-server.mjs')], repo, webEnv(adminPort));
recordPids();
// A spawn 'error' event comes on a later tick.
await sleep(100);
if (spawnErrors.length > 0 || Object.keys(started).length < 3) {
  stopStarted();
  fail(`could not start every process (${spawnErrors.join(', ') || 'no PID'}); stopped what had started`);
}

const deadline = Date.now() + WAIT_MS;
const pending = new Map([
  ['api', () => ready(`${apiUrl}/api/health`, async (res) => res.ok && (await res.json()).status === 'ok')],
  ['store', () => ready(`${storeUrl}/`)],
  ['admin', () => ready(`${adminUrl}/`)],
]);
while (pending.size > 0 && Date.now() < deadline) {
  for (const [name, check] of pending) if (await check()) pending.delete(name);
  if (pending.size > 0) await sleep(1_000);
}
if (pending.size > 0) {
  stopStarted();
  for (const name of pending.keys()) {
    const log = readFileSync(join(stateDir, `${name}.log`), 'utf8')
      .split('\n')
      .slice(-20)
      .join('\n');
    console.error(`--- ${name}.log (last lines) ---\n${log}`);
  }
  fail(`not ready after ${WAIT_MS / 1000} s: ${[...pending.keys()].join(', ')} (stopped every process it started)`);
}
console.log(
  `a11y stack up: api ${apiUrl} (pid ${started.api}), store ${storeUrl} (pid ${started.store}), ` +
    `admin ${adminUrl} (pid ${started.admin})`,
);
