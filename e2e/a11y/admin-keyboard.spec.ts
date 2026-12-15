import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { httpCredentialsFor } from '../support/auth-file.mjs';
import { adminOrigin } from '../support/pages';
import { AUTH_DIR, expect, test } from '../support/test';

// Admin keyboard behaviour in a real browser (9d-2 Task 4, `dev/reports/9d/pass-admin.md`). Signed in as the a11y
// Super Admin. Read-only: every dialog is cancelled, and the save test checks that nothing is sent.
test.use({
  baseURL: adminOrigin(),
  httpCredentials: httpCredentialsFor(adminOrigin()),
  storageState: join(AUTH_DIR, 'admin.json'),
});

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('main h1')).toBeVisible();
}

test.describe('admin keyboard', () => {
  // oxlint-disable-next-line no-empty-pattern -- Playwright hooks take their fixtures as a destructured object
  test.beforeEach(({}, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('desktop'), 'one width is enough: the behaviour is width-independent');
  });

  test('AD-1: a menu link moves the focus to the new screen h1', async ({ page }) => {
    await open(page, '/');
    await page.locator('nav a[href="/orders"]').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.locator('main h1')).toBeFocused();
  });

  test('AD-2: a disabled save button keeps the focus and sends nothing on Enter', async ({ page, fixtures }) => {
    await open(page, `/catalog/products/${fixtures.productId}`);
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET') writes.push(`${r.method()} ${r.url()}`);
    });
    // nothing changed yet, so "שמירה" is disabled (aria-disabled, still focusable)
    const save = page.getByRole('button', { name: 'שמירה', exact: true });
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await save.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await page.waitForTimeout(500);
    await expect(save).toBeFocused();
    expect(writes).toEqual([]);
  });

  test('AD-3: the confirm dialog is named by its question, starts on "ביטול" and Escape returns the focus', async ({
    page,
    fixtures,
  }) => {
    await open(page, `/orders/${fixtures.orderNumber}`);
    const opener = page.getByRole('button', { name: /^העברה לסטטוס/ }).first();
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName(/להעביר את ההזמנה/);
    await expect(dialog.getByRole('button', { name: 'ביטול' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('AD-4: a customer search announces the result count', async ({ page }) => {
    await open(page, '/customers');
    await expect(page.locator('main [role="status"]').first()).toHaveText(
      /^(נמצאו \d+ לקוחות|נמצא לקוח אחד|לא נמצאו לקוחות)\.$/,
    );
  });
});
