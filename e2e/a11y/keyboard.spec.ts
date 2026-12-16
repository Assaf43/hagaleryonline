import type { Page } from '@playwright/test';
import { storeOrigin } from '../support/pages';
import { expect, test } from '../support/test';

// Keyboard behaviour in a real browser (9d-2 Task 1; audit round 1 F-01, F-02, F-03, F-05). The unit specs hold the
// logic; these check what only a browser can: modal inertness, scroll padding, focus after real navigation.
// Read-only: no order, no account, nothing saved.

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

/** What has the focus: tag, id, classes and accessible text, for readable failures. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return 'body';
    return `${el.tagName.toLowerCase()}#${el.id}.${el.className} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40)}"`;
  });

const desktopOnly = (name: string) => !name.startsWith('desktop');

test.describe('keyboard', () => {
  test('the skip link is the first Tab stop and moves the focus to <main> without leaving the page', async ({
    page,
    fixtures,
  }) => {
    const path = `/room/${fixtures.roomSlug}`;
    await open(page, path);
    await page.keyboard.press('Tab');
    await expect(page.locator('a.skip-link')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    expect(new URL(page.url()).pathname).toBe(path);
    await expect(page.locator('main#main')).toBeFocused();
  });

  test('F-01: Shift+Tab never leaves the focused element under the sticky header', async ({ page, fixtures }) => {
    await open(page, `/room/${fixtures.roomSlug}`);
    // Start from the last focusable element of <main>.
    await page.locator('main a, main button').last().focus();
    const hidden: string[] = [];
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Shift+Tab');
      await page.waitForTimeout(50);
      const where = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        const header = document.querySelector('header.header');
        if (!el || !header || header.contains(el) || !document.querySelector('main')?.contains(el)) return null;
        const r = el.getBoundingClientRect();
        const bottom = header.getBoundingClientRect().bottom;
        return r.top < bottom - 1 ? `${el.tagName} top ${Math.round(r.top)} < header ${Math.round(bottom)}` : null;
      });
      if (where) hidden.push(where);
    }
    expect(hidden).toEqual([]);
  });

  test('F-02: the filters panel keeps Tab and Shift+Tab inside and Escape returns to "סינון"', async ({
    page,
    fixtures,
  }) => {
    await open(page, `/category/${fixtures.categorySlug}`);
    const button = page.locator('button.btn-filter');
    await button.click();
    await expect(page.locator('#filters .drawer-close')).toBeFocused();
    const inside = () => page.evaluate(() => !!document.getElementById('filters')?.contains(document.activeElement));
    await page.keyboard.press('Shift+Tab');
    expect(await inside(), await focused(page)).toBe(true);
    await page.locator('#filters .filters-foot .btn-primary').focus();
    await page.keyboard.press('Tab');
    expect(await inside(), await focused(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#filters')).not.toHaveAttribute('open', '');
    await expect(button).toBeFocused();
  });

  test('F-03: removing a filter chip keeps the focus on the page', async ({ page, fixtures }) => {
    await open(page, `/category/${fixtures.categorySlug}?${fixtures.categoryQuery}`);
    const chip = page.locator('.active-filters .chip').first();
    await chip.focus();
    await page.keyboard.press('Enter');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(200);
    expect(await focused(page)).not.toBe('body');
  });

  test("F-03: Escape in a room's mega-menu returns the focus to that room's button (D4: one item per room)", async ({
    page,
  }, testInfo) => {
    test.skip(desktopOnly(testInfo.project.name), 'the mega-menu is the desktop navigation');
    await open(page, '/');
    const trigger = page.locator('button.nav-room').first();
    const panelId = (await trigger.getAttribute('aria-controls'))!;
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    expect(await page.evaluate((id) => !!document.getElementById(id)?.contains(document.activeElement), panelId)).toBe(
      true,
    );
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  test('B2: a second room opens its own panel and closes the first; Escape returns to the second', async ({
    page,
  }, testInfo) => {
    test.skip(desktopOnly(testInfo.project.name), 'the mega-menu is the desktop navigation');
    await open(page, '/');
    const rooms = page.locator('button.nav-room');
    test.skip((await rooms.count()) < 2, 'needs two rooms with products');
    const first = rooms.nth(0);
    const second = rooms.nth(1);
    await first.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await second.focus();
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('aria-expanded', 'false');
    await expect(second).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await expect(second).toBeFocused();
    await expect(second).toHaveAttribute('aria-expanded', 'false');
  });

  test('F-05: an empty sign-in moves the focus to the first invalid field', async ({ page }) => {
    await open(page, '/account');
    await page.locator('form.password-form button[type="submit"]').click();
    await expect(page.locator('#si-email')).toBeFocused();
    await expect(page.locator('#si-email')).toHaveAttribute('aria-invalid', 'true');
  });

  test('cart: after "הסרה" the focus stays in the cart (title once it is empty)', async ({ page, fixtures }) => {
    await page.goto('/');
    const res = await page.request.post('/api/cart/items', {
      data: { variantId: fixtures.variantId, quantity: 1 },
      headers: { Origin: storeOrigin() },
    });
    expect(res.ok()).toBe(true);
    await open(page, '/cart');
    const remove = page.locator('ul.lines button.remove').first();
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('main h1')).toBeFocused();
  });

  test('returns: an empty "המשך" moves the focus to the first invalid field', async ({ page }) => {
    await open(page, '/returns');
    await page.locator('form.stack button[type="submit"]').click();
    const first = page.locator('form.stack [aria-invalid="true"]').first();
    await expect(first).toBeFocused();
  });
});
