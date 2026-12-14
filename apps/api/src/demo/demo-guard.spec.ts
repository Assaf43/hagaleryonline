import { isAbsolute, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertDemoAllowed, demoSourceDir } from './demo-guard.js';

describe('assertDemoAllowed', () => {
  it('refuses production without APP_ENV', () => {
    expect(() => assertDemoAllowed({ NODE_ENV: 'production' })).toThrow('demo-catalog refuses to run in production');
  });
  it('refuses production with APP_ENV=production', () => {
    expect(() => assertDemoAllowed({ NODE_ENV: 'production', APP_ENV: 'production' })).toThrow(
      'demo-catalog refuses to run in production',
    );
  });
  it('allows production builds on staging', () => {
    expect(() => assertDemoAllowed({ NODE_ENV: 'production', APP_ENV: 'staging' })).not.toThrow();
  });
  it('allows development and an unset NODE_ENV', () => {
    expect(() => assertDemoAllowed({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => assertDemoAllowed({})).not.toThrow();
  });
});

describe('demoSourceDir', () => {
  it('defaults to an absolute <repo>/storage/demo-source', () => {
    const dir = demoSourceDir({});
    expect(isAbsolute(dir)).toBe(true);
    expect(dir.replaceAll('\\', '/')).toMatch(/\/storage\/demo-source$/);
    // The repo root holds apps/api (this spec lives in apps/api/src/demo).
    expect(dir).toBe(resolve(import.meta.dirname, '../../../../storage/demo-source'));
  });
  it('honours DEMO_SOURCE_DIR (blank counts as unset)', () => {
    expect(demoSourceDir({ DEMO_SOURCE_DIR: '/tmp/x' })).toBe(resolve('/tmp/x'));
    expect(demoSourceDir({ DEMO_SOURCE_DIR: '  ' }).replaceAll('\\', '/')).toMatch(/\/storage\/demo-source$/);
  });
});
