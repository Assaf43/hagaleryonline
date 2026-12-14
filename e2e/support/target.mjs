/**
 * Where the a11y run points (`A11Y_TARGET`) and what it may do there. Pure functions, covered by
 * scripts/a11y-target.spec.mjs.
 *
 * - `local` (default): the local stack or CI. The global setup signs in the a11y Super Admin and creates its data.
 * - `staging`: read-only. No sign-in, no writes, fixtures from public GET endpoints only; pages that need setup data
 *   are skipped with STAGING_SKIP.
 */

export const TARGETS = ['local', 'staging'];

export const STAGING_SKIP = 'skipped on staging: needs setup data (covered by CI and the auditor by hand)';

/** The six Playwright projects (playwright.config.ts builds them from this list). */
export const PROJECT_NAMES = ['mobile', 'mobile-dark', 'tablet', 'tablet-dark', 'desktop', 'desktop-dark'];

/**
 * @param {Record<string, string | undefined>} env
 * @returns {'local' | 'staging'}
 */
export function targetOf(env) {
  const value = env.A11Y_TARGET || 'local';
  if (!TARGETS.includes(value)) throw new Error(`A11Y_TARGET must be one of ${TARGETS.join(', ')}`);
  return /** @type {'local' | 'staging'} */ (value);
}

const isHttps = (value) => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

const isLoopback = (value) => {
  try {
    return LOOPBACK_HOSTS.includes(new URL(value).hostname);
  } catch {
    return false;
  }
};

/**
 * Problems of the environment for its target; empty means the run may start. Local mode writes setup data, so it may
 * only point at loopback addresses and never holds the staging basic-auth file (staging is read-only and is reached
 * only with A11Y_TARGET=staging). Staging needs the basic-auth file and https addresses for both apps. Never echoes a
 * value.
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function checkTargetEnv(env) {
  let target;
  try {
    target = targetOf(env);
  } catch (error) {
    return [error.message];
  }
  const problems = [];
  if (target === 'local') {
    if (env.BASE_URL && !isLoopback(env.BASE_URL))
      problems.push('A11Y_TARGET=local needs a loopback BASE_URL (localhost, 127.0.0.1 or [::1])');
    if (env.ADMIN_URL && !isLoopback(env.ADMIN_URL))
      problems.push('A11Y_TARGET=local needs a loopback ADMIN_URL (localhost, 127.0.0.1 or [::1])');
    if (env.STAGING_AUTH_FILE)
      problems.push('A11Y_TARGET=local refuses STAGING_AUTH_FILE (staging runs only with A11Y_TARGET=staging)');
    return problems;
  }
  if (!env.STAGING_AUTH_FILE) problems.push('A11Y_TARGET=staging needs STAGING_AUTH_FILE (the basic-auth curl config)');
  if (!isHttps(env.BASE_URL ?? '')) problems.push('A11Y_TARGET=staging needs an https BASE_URL');
  if (!isHttps(env.ADMIN_URL ?? '')) problems.push('A11Y_TARGET=staging needs an https ADMIN_URL');
  return problems;
}

/**
 * Which pages run and which are skipped (with the reason shown in the reports). On staging only pages reachable
 * without creating data run: the public storefront pages and the admin login. `landingSlug`: undefined while not
 * known yet (test collection), null when the target has no live landing page (staging without one).
 * @template {{ id: string; app: 'store' | 'admin'; auth?: string; needsData?: boolean }} P
 * @param {P[]} pages
 * @param {'local' | 'staging'} target
 * @param {{ landingSlug?: string | null }} [known]
 * @returns {{ page: P; skip: string | null }[]}
 */
export function selectPages(pages, target, known = {}) {
  return pages.map((page) => {
    if (target !== 'staging') return { page, skip: null };
    const signedInAdmin = page.app === 'admin' && page.auth !== 'none';
    const noLanding = page.id === 'store.landing' && known.landingSlug === null;
    return { page, skip: page.needsData || signedInAdmin || noLanding ? STAGING_SKIP : null };
  });
}

/**
 * The a11y stack and the Super Admin CLI may only touch a database whose name ends in `_a11y` (never the dev or the
 * e2e database). Returns the problem, or null when the URL is fine. Never echoes the URL.
 * @param {string | undefined} url
 * @returns {string | null}
 */
export function checkA11yDatabaseUrl(url) {
  if (!url) return 'DATABASE_URL is required (a database whose name ends in _a11y)';
  let name;
  try {
    name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    return 'DATABASE_URL is not a valid URL';
  }
  if (!name.endsWith('_a11y')) {
    return 'DATABASE_URL must name a database ending in _a11y (e.g. hagalery_a11y), never the dev or e2e database';
  }
  return null;
}

/**
 * The message of a failed setup request: method, path and status (or "network error"), nothing else — never
 * Playwright's call log, headers or a body. Long path segments (tokens, transaction ids) are replaced by `<id>`.
 * @param {string} method
 * @param {string} path
 * @param {number | null} status null for a network error
 */
export function setupErrorMessage(method, path, status) {
  const clean = path
    .split('?')[0]
    .split('/')
    .map((part) => (part.length > 20 ? '<id>' : part))
    .join('/');
  return `a11y setup: ${method.toUpperCase()} ${clean} ${status === null ? 'network error' : `answered ${status}`}`;
}
