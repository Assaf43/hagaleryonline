import { join } from 'node:path';
import { httpCredentialsFor } from '../support/auth-file.mjs';
import { PAGES, adminOrigin } from '../support/pages';
import { checkPage, pageRows } from '../support/run-page';
import { AUTH_DIR, test } from '../support/test';

// Admin screens (spec 9d, lower priority than the storefront): signed in as the a11y Super Admin, except the login.
// The basic-auth credentials (staging) go to the admin host only.
test.use({ baseURL: adminOrigin(), httpCredentials: httpCredentialsFor(adminOrigin()) });

for (const { page: p, skip } of pageRows(PAGES.filter((page) => page.app === 'admin'))) {
  test.describe(() => {
    if (skip) test.skip(true, skip);
    test.use({
      storageState: p.auth === 'none' ? { cookies: [], origins: [] } : join(AUTH_DIR, 'admin.json'),
    });
    test(p.id, async ({ page, fixtures, theme }, testInfo) => {
      await checkPage(page, p, fixtures, theme, testInfo);
    });
  });
}
