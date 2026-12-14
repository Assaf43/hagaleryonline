import type { Page, TestInfo } from '@playwright/test';
import { expectNoViolations } from './axe';
import { openPage } from './open-page';
import type { A11yPage, Fixtures } from './pages';
import { selectPages, targetOf } from './target.mjs';
import { test } from './test';

export const TARGET = targetOf(process.env);

/**
 * The pages of a spec with their skip reason for this target (staging: needs setup data). A spec declares a skipped
 * page with `test.skip(true, reason)` inside its own describe, so the reason shows in `--list` / the reports.
 */
export const pageRows = (pages: A11yPage[]) => selectPages(pages, TARGET);

/**
 * The body of one page test: re-checks the skip once the fixtures are known (the landing page on staging), opens
 * the page and runs axe.
 */
export async function checkPage(
  page: Page,
  p: A11yPage,
  fixtures: Fixtures,
  theme: 'light' | 'dark',
  testInfo: TestInfo,
): Promise<void> {
  const [known] = selectPages([p], TARGET, { landingSlug: fixtures.landingSlug });
  test.skip(known.skip !== null, known.skip ?? '');
  await openPage(page, p, fixtures, theme);
  await expectNoViolations(page, p.id, testInfo);
}
