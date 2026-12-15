import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { openPage } from '../support/open-page';
import { PAGES } from '../support/pages';
import { pageRows } from '../support/run-page';
import { AUTH_DIR, expect, test } from '../support/test';

const CUSTOMER = join(AUTH_DIR, 'customer.json');

// Structure and reflow (9d-2 Task 1): what axe does not judge on its own. Per storefront page: lang/dir, one h1, no
// skipped heading level, one banner / main / contentinfo; and no horizontal scroll at 320 and 640 CSS px wide, which
// is what 400% and 200% zoom of a 1280 px window give (WCAG 1.4.10, 1.4.4). Run once, in the desktop project.

async function structure(page: Page) {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const s = getComputedStyle(el);
      const hiddenByClass = el.closest('.visually-hidden') !== null;
      return hiddenByClass || (s.display !== 'none' && s.visibility !== 'hidden' && !el.closest('[hidden],[inert]'));
    };
    const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
      .filter(visible)
      .filter((h) => !h.closest('dialog:not([open])'))
      .map((h) => Number(h.tagName[1]));
    const skips: string[] = [];
    headings.forEach((level, i) => {
      if (i > 0 && level > headings[i - 1] + 1) skips.push(`h${headings[i - 1]} → h${level}`);
    });
    const count = (sel: string) => [...document.querySelectorAll(sel)].filter(visible).length;
    return {
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      h1: headings.filter((l) => l === 1).length,
      skips,
      banner: count('header:not(main header):not(article header):not(section header), [role="banner"]'),
      main: count('main, [role="main"]'),
      contentinfo: count('footer:not(main footer):not(article footer):not(section footer), [role="contentinfo"]'),
    };
  });
}

const overflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.left < -1 || r.right > width + 1) && !el.closest('[inert],dialog:not([open])');
      })
      .filter((el) => getComputedStyle(el).position !== 'fixed' && !el.closest('.visually-hidden, .skip-link'))
      .slice(0, 3)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
    return { scroll: document.documentElement.scrollWidth - width, wide };
  });

for (const { page: p, skip } of pageRows(PAGES.filter((page) => page.app === 'store'))) {
  test.describe(() => {
    if (skip) test.skip(true, skip);
    test(`structure ${p.id}`, async ({ page, fixtures }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'structure and reflow run once, in the desktop project');
      if (p.auth === 'customer') {
        test.skip(!existsSync(CUSTOMER), 'no customer: the global setup had no dev message viewer');
        await page.context().addCookies(JSON.parse(readFileSync(CUSTOMER, 'utf8')).cookies);
      }
      await openPage(page, p, fixtures, 'light');
      const s = await structure(page);
      expect(s, p.id).toEqual({ lang: 'he', dir: 'rtl', h1: 1, skips: [], banner: 1, main: 1, contentinfo: 1 });

      for (const width of [640, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(300);
        const o = await overflow(page);
        expect(o.scroll, `${p.id} at ${width}px scrolls sideways: ${o.wide.join(', ')}`).toBeLessThanOrEqual(1);
      }
    });
  });
}

// A-13 (WCAG 2.5.8): breadcrumb and footer links are at least 24 × 24 CSS px.
test('small links are at least 24 × 24', async ({ page, fixtures }, testInfo) => {
  test.skip(!['mobile', 'desktop'].includes(testInfo.project.name), 'one narrow and one wide run');
  await page.goto(`/product/${fixtures.productSlug}`);
  await page.waitForLoadState('networkidle');
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.crumbs a, footer a')]
      .filter((a) => a.offsetParent !== null)
      .map((a) => ({
        text: a.innerText.trim(),
        w: a.getBoundingClientRect().width,
        h: a.getBoundingClientRect().height,
      }))
      .filter((r) => r.w < 23.5 || r.h < 23.5)
      .map((r) => `${r.text} ${Math.round(r.w)}×${Math.round(r.h)}`),
  );
  expect(small).toEqual([]);
});
