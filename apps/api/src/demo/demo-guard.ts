import { resolve } from 'node:path';
import { allowsMockProviders, type EnvSource } from '../config/app-env.js';

/**
 * Every demo-catalog subcommand calls this first, before any application context exists (decision 114): the demo
 * runs outside production, and in a production build only with `APP_ENV=staging` (the same switch the mock providers
 * use).
 */
export function assertDemoAllowed(env: EnvSource): void {
  if (!allowsMockProviders(env)) throw new Error('demo-catalog refuses to run in production');
}

/**
 * Folder of the downloaded demo photos and the run's state file. Default `<repo root>/storage/demo-source` (git-ignored
 * through `/storage/`), found from this file so it does not depend on the working directory (this file is four levels
 * under the repo root in both `src/` and `dist/`); `DEMO_SOURCE_DIR` overrides it, a relative value against the
 * working directory.
 */
export function demoSourceDir(env: Record<string, string | undefined>): string {
  const custom = env.DEMO_SOURCE_DIR?.trim();
  return custom ? resolve(custom) : resolve(import.meta.dirname, '../../../../storage/demo-source');
}
