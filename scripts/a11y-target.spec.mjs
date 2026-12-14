import { describe, expect, it } from 'vitest';
import {
  STAGING_SKIP,
  checkA11yDatabaseUrl,
  checkTargetEnv,
  selectPages,
  setupErrorMessage,
  targetOf,
} from '../e2e/support/target.mjs';
import { PAGES } from '../e2e/support/pages.ts';

const STAGING_ENV = {
  A11Y_TARGET: 'staging',
  STAGING_AUTH_FILE: '/tmp/auth.txt',
  BASE_URL: 'https://staging.example.test',
  ADMIN_URL: 'https://admin-staging.example.test',
};

describe('targetOf / checkTargetEnv', () => {
  it('defaults to local and refuses an unknown target', () => {
    expect(targetOf({})).toBe('local');
    expect(() => targetOf({ A11Y_TARGET: 'prod' })).toThrow(/local, staging/);
    expect(checkTargetEnv({ A11Y_TARGET: 'prod' })).toHaveLength(1);
  });

  it('local accepts unset or loopback addresses only', () => {
    expect(checkTargetEnv({})).toEqual([]);
    expect(checkTargetEnv({ BASE_URL: 'http://localhost:4400' })).toEqual([]);
    expect(checkTargetEnv({ BASE_URL: 'http://127.0.0.1:4400', ADMIN_URL: 'http://[::1]:4500' })).toEqual([]);
    expect(checkTargetEnv({ A11Y_TARGET: 'local', ADMIN_URL: 'http://localhost:4500' })).toEqual([]);
  });

  it('local refuses a non-loopback address and the staging auth file, with fixed messages', () => {
    expect(
      checkTargetEnv({
        BASE_URL: 'https://staging.example.test',
        ADMIN_URL: 'https://admin-staging.example.test',
        STAGING_AUTH_FILE: '/tmp/secret-auth.txt',
      }),
    ).toEqual([
      'A11Y_TARGET=local needs a loopback BASE_URL (localhost, 127.0.0.1 or [::1])',
      'A11Y_TARGET=local needs a loopback ADMIN_URL (localhost, 127.0.0.1 or [::1])',
      'A11Y_TARGET=local refuses STAGING_AUTH_FILE (staging runs only with A11Y_TARGET=staging)',
    ]);
    // look-alikes and junk are not loopback
    for (const url of ['http://localhost.evil.net', 'http://127.0.0.2', 'not a url', 'http://10.0.0.5:4400'])
      expect(checkTargetEnv({ BASE_URL: url })).toHaveLength(1);
    expect(checkTargetEnv({ STAGING_AUTH_FILE: '/tmp/a' }).join('\n')).not.toContain('/tmp/a');
  });

  it('staging needs the auth file and https addresses for both apps', () => {
    expect(checkTargetEnv(STAGING_ENV)).toEqual([]);
    const problems = checkTargetEnv({ A11Y_TARGET: 'staging', BASE_URL: 'http://staging.example.test' });
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).toMatch(/STAGING_AUTH_FILE/);
    expect(problems.join('\n')).toMatch(/https BASE_URL/);
    expect(problems.join('\n')).toMatch(/https ADMIN_URL/);
  });
});

describe('selectPages', () => {
  const skipped = (rows) => rows.filter((r) => r.skip).map((r) => r.page.id);

  it('local runs every page', () => {
    expect(skipped(selectPages(PAGES, 'local'))).toEqual([]);
  });

  it('staging skips the pages that need setup data and every signed-in admin screen, with the exact reason', () => {
    const rows = selectPages(PAGES, 'staging');
    expect(skipped(rows)).toEqual([
      'store.cart',
      'store.checkout',
      'store.sandbox-pay',
      'store.confirmation',
      'store.account',
      'admin.dashboard',
      'admin.products',
      'admin.product-form',
      'admin.orders',
      'admin.order-view',
      'admin.store-sale',
      'admin.content-site',
      'admin.content-pages',
      'admin.content-home',
      'admin.system',
    ]);
    for (const r of rows) if (r.skip) expect(r.skip).toBe(STAGING_SKIP);
    expect(STAGING_SKIP).toBe('skipped on staging: needs setup data (covered by CI and the auditor by hand)');
  });

  it('staging skips the landing page only once it is known there is none', () => {
    const landing = (known) => selectPages(PAGES, 'staging', known).find((r) => r.page.id === 'store.landing').skip;
    expect(landing(undefined)).toBeNull();
    expect(landing({ landingSlug: 'winter' })).toBeNull();
    expect(landing({ landingSlug: null })).toBe(STAGING_SKIP);
    expect(selectPages(PAGES, 'local', { landingSlug: null }).every((r) => r.skip === null)).toBe(true);
  });
});

describe('checkA11yDatabaseUrl', () => {
  it('accepts a database ending in _a11y', () => {
    expect(checkA11yDatabaseUrl('postgresql://u:p@localhost:5432/hagalery_a11y')).toBeNull();
    expect(checkA11yDatabaseUrl('postgresql://u:p@localhost:5432/hagalery_a11y?schema=public')).toBeNull();
  });

  it('refuses the dev, e2e and other databases, without echoing the URL', () => {
    for (const url of [
      'postgresql://u:secret-pw@localhost:5432/hagalery',
      'postgresql://u:secret-pw@localhost:5432/hagalery_test',
      'postgresql://u:secret-pw@localhost:5432/hagalery_a11y_old',
    ]) {
      const problem = checkA11yDatabaseUrl(url);
      expect(problem).toMatch(/_a11y/);
      expect(problem).not.toContain('secret-pw');
    }
    expect(checkA11yDatabaseUrl(undefined)).toMatch(/required/);
    expect(checkA11yDatabaseUrl('not a url')).toMatch(/not a valid URL/);
  });
});

describe('setupErrorMessage', () => {
  it('names method, path and status only, tokens and query strings replaced', () => {
    expect(setupErrorMessage('post', '/api/cart/items', 409)).toBe('a11y setup: POST /api/cart/items answered 409');
    expect(setupErrorMessage('get', '/api/admin/links/abcdefghijklmnopqrstuvwxyz0123', 404)).toBe(
      'a11y setup: GET /api/admin/links/<id> answered 404',
    );
    expect(setupErrorMessage('get', '/api/orders/5?t=secret-token', null)).toBe(
      'a11y setup: GET /api/orders/5 network error',
    );
  });
});
