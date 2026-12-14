import { join } from 'node:path';
import { expectNoViolations } from '../support/axe';
import { openPage } from '../support/open-page';
import { PAGES, adminOrigin } from '../support/pages';
import { AUTH_DIR, test } from '../support/test';

// Admin screens (spec 9d, lower priority than the storefront): signed in as the a11y Super Admin, except the login.
test.use({ baseURL: adminOrigin() });

for (const p of PAGES.filter((page) => page.app === 'admin')) {
  test.describe(() => {
    test.use({
      storageState: p.auth === 'none' ? { cookies: [], origins: [] } : join(AUTH_DIR, 'admin.json'),
    });
    test(p.id, async ({ page, fixtures, theme }, testInfo) => {
      await openPage(page, p, fixtures, theme);
      await expectNoViolations(page, p.id, testInfo);
    });
  });
}
