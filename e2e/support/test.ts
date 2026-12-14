import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as base } from '@playwright/test';
import { adminOrigin, storeOrigin, type Fixtures } from './pages';

export const AUTH_DIR = join(import.meta.dirname, '../.auth');

/**
 * The a11y test: `theme` is a project option (the `-dark` projects set it), which puts the `hg-theme=dark` cookie on
 * both hosts before any page opens (GEN-05: dark only when chosen). `fixtures` is the global setup's test data.
 */
export const test = base.extend<{ theme: 'light' | 'dark'; fixtures: Fixtures }>({
  theme: ['light', { option: true }],
  context: async ({ context, theme }, use) => {
    if (theme === 'dark') {
      await context.addCookies(
        [storeOrigin(), adminOrigin()].map((url) => ({
          name: 'hg-theme',
          value: 'dark',
          url,
          sameSite: 'Lax' as const,
        })),
      );
    }
    await use(context);
  },
  // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as a destructured object
  fixtures: async ({}, use) => {
    await use(JSON.parse(readFileSync(join(AUTH_DIR, 'fixtures.json'), 'utf8')) as Fixtures);
  },
});

export { expect } from '@playwright/test';
