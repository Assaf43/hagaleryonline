import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { pathOf, type A11yPage, type Fixtures } from './pages';

/**
 * Opens the page and waits until the network is quiet and its h1 is visible (every page and admin screen has one).
 * It also checks the page was not redirected elsewhere (e.g. the account page to the sign-in) and that the dark
 * projects really render dark, so a run never passes by checking the wrong page or theme.
 */
export async function openPage(page: Page, p: A11yPage, f: Fixtures, theme: 'light' | 'dark'): Promise<void> {
  if (p.setup) await p.setup(page, f);
  const path = pathOf(p, f);
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('h1').first(), `${p.id}: no visible h1`).toBeVisible();
  const expected = new URL(path, 'http://x').pathname;
  expect(new URL(page.url()).pathname, `${p.id}: redirected`).toBe(expected);
  if (theme === 'dark') await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  else await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
}
