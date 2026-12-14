import { defineConfig, type PlaywrightTestOptions } from '@playwright/test';
import { httpCredentialsFor } from './support/auth-file.mjs';
import { storeOrigin } from './support/pages';
import { PROJECT_NAMES, checkTargetEnv } from './support/target.mjs';

// The a11y harness (spec 9d-1): axe over the storefront and the admin, Chromium only, three viewports × light / dark.
// BASE_URL / ADMIN_URL: the storefront and admin (default: the local dev servers). A11Y_TARGET=staging is read-only
// and needs STAGING_AUTH_FILE (the basic-auth curl config, guide staging-auth-file.md) and https addresses; traces are
// off whenever the auth file is set, so the gate's credentials never land in a trace file. See e2e/README.md.
const problems = checkTargetEnv(process.env);
if (problems.length > 0) throw new Error(`a11y: ${problems.join('; ')}`);
const authFile = process.env.STAGING_AUTH_FILE;

const VIEWPORTS: Record<string, Partial<PlaywrightTestOptions>> = {
  mobile: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  tablet: { viewport: { width: 768, height: 1024 }, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 } },
};

export default defineConfig<{ theme: 'light' | 'dark' }>({
  testDir: './a11y',
  outputDir: './test-results',
  globalSetup: './support/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: storeOrigin(),
    browserName: 'chromium',
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    httpCredentials: httpCredentialsFor(storeOrigin()),
    trace: authFile ? 'off' : 'retain-on-failure',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  // PROJECT_NAMES (target.mjs) lists the same six names for the allow-list's `projects`.
  projects: PROJECT_NAMES.map((name) => ({
    name,
    use: {
      ...VIEWPORTS[name.replace(/-dark$/, '')],
      theme: name.endsWith('-dark') ? ('dark' as const) : ('light' as const),
    },
  })),
});
