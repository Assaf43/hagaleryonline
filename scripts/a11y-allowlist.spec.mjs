import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkAllowlist, filterViolations } from '../e2e/support/allowlist.mjs';
import { PAGE_IDS } from '../e2e/support/page-ids.mjs';
import { PAGES } from '../e2e/support/pages.ts';
import { PROJECT_NAMES } from '../e2e/support/target.mjs';

const real = JSON.parse(readFileSync(new URL('../e2e/a11y-allowlist.json', import.meta.url), 'utf8'));
const entry = (patch = {}) => ({
  rule: 'color-contrast',
  page: 'store.home',
  reason: 'gray-500 on white, token change in 9d-2',
  removedBy: '9d-2',
  ...patch,
});
const violation = (id, impact = 'serious') => ({ id, impact, nodes: [{ target: ['.x'] }] });

describe('the a11y allow-list', () => {
  it('the real e2e/a11y-allowlist.json passes against the page ids', () => {
    expect(checkAllowlist(real, PAGE_IDS, PROJECT_NAMES)).toEqual([]);
  });

  it('pages.ts defines exactly the listed page ids, each under its own app', () => {
    expect(PAGES.map((p) => p.id)).toEqual(PAGE_IDS);
    for (const p of PAGES) expect(p.id.startsWith(`${p.app}.`)).toBe(true);
  });

  it('page ids are app-prefixed and unique', () => {
    expect(new Set(PAGE_IDS).size).toBe(PAGE_IDS.length);
    for (const id of PAGE_IDS) expect(id).toMatch(/^(store|admin)\.[a-z0-9-]+$/);
  });
});

describe('checkAllowlist', () => {
  it('accepts a complete entry', () => {
    expect(checkAllowlist([entry()], ['store.home'])).toEqual([]);
  });

  it('needs an array', () => {
    expect(checkAllowlist({}, ['store.home'])).toEqual(['the allow-list must be a JSON array']);
  });

  it('reports a missing reason, a missing removedBy and an unknown page', () => {
    const problems = checkAllowlist(
      [entry({ reason: '' }), entry({ removedBy: undefined }), entry({ page: 'store.nope' })],
      ['store.home'],
    );
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/entry 0.*reason/);
    expect(problems[1]).toMatch(/entry 1.*removedBy/);
    expect(problems[2]).toMatch(/entry 2.*unknown page "store\.nope"/);
  });

  it('reports a missing rule and a duplicate (rule, page) pair', () => {
    const problems = checkAllowlist([entry({ rule: '' }), entry(), entry()], ['store.home']);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/entry 0.*rule/);
    expect(problems[1]).toMatch(/entry 2.*duplicate/);
  });
});

describe('checkAllowlist projects', () => {
  it('accepts known project names and reports unknown or empty ones', () => {
    expect(checkAllowlist([entry({ projects: ['mobile', 'mobile-dark'] })], ['store.home'], PROJECT_NAMES)).toEqual([]);
    const problems = checkAllowlist(
      [entry({ projects: ['phone'] }), entry({ page: 'store.cart', projects: [] }), entry({ projects: 'mobile' })],
      ['store.home', 'store.cart'],
      PROJECT_NAMES,
    );
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/entry 0.*unknown project "phone"/);
    expect(problems[1]).toMatch(/entry 1.*projects/);
    expect(problems[2]).toMatch(/entry 2.*projects/);
  });
});

describe('filterViolations projects', () => {
  const mobileOnly = entry({ projects: ['mobile'] });

  it('applies an entry only in its projects', () => {
    expect(filterViolations([violation('color-contrast')], 'store.home', [mobileOnly], 'mobile').failing).toEqual([]);
    expect(
      filterViolations([violation('color-contrast')], 'store.home', [mobileOnly], 'desktop').failing.map((v) => v.id),
    ).toEqual(['color-contrast']);
  });

  it('judges staleness only in its projects', () => {
    expect(filterViolations([], 'store.home', [mobileOnly], 'desktop').stale).toEqual([]);
    expect(filterViolations([], 'store.home', [mobileOnly], 'mobile').stale).toEqual([mobileOnly]);
  });

  it('an entry without projects applies in every project', () => {
    expect(filterViolations([], 'store.home', [entry()], 'tablet-dark').stale).toEqual([entry()]);
  });
});

describe('filterViolations', () => {
  it('drops allow-listed (rule, page) pairs and keeps the rest', () => {
    const result = filterViolations([violation('color-contrast'), violation('label', 'critical')], 'store.home', [
      entry(),
      entry({ rule: 'label', page: 'store.cart' }),
    ]);
    expect(result.failing.map((v) => v.id)).toEqual(['label']);
    expect(result.stale).toEqual([]);
  });

  it('reports an entry of this page whose rule did not fire as stale', () => {
    const result = filterViolations(
      [],
      'store.home',
      [entry(), entry({ rule: 'label', page: 'store.cart' })],
      'desktop',
    );
    expect(result.failing).toEqual([]);
    expect(result.stale).toEqual([entry()]);
  });
});
