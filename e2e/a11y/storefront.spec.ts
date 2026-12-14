import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGES } from '../support/pages';
import { checkPage, pageRows } from '../support/run-page';
import { AUTH_DIR, test } from '../support/test';

const CUSTOMER = join(AUTH_DIR, 'customer.json');

// Storefront pages (IS 5568 / WCAG AA, spec 9d): axe on each page, per project (viewport × theme).
for (const { page: p, skip } of pageRows(PAGES.filter((page) => page.app === 'store'))) {
  test.describe(() => {
    if (skip) test.skip(true, skip);
    test(p.id, async ({ page, fixtures, theme }, testInfo) => {
      if (p.auth === 'customer') {
        test.skip(!existsSync(CUSTOMER), 'no customer: the global setup had no dev message viewer');
        await page.context().addCookies(JSON.parse(readFileSync(CUSTOMER, 'utf8')).cookies);
      }
      await checkPage(page, p, fixtures, theme, testInfo);
    });
  });
}
