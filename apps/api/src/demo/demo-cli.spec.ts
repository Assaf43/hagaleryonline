import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoMain, parseDemoArgs } from './demo-cli.js';
import { defaultHomeSections } from './default-home.js';

describe('demo CLI routing', () => {
  afterEach(() => vi.restoreAllMocks());

  it('an unknown subcommand or flag is a usage error (exit 2), before any database work', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((m: string) => void errors.push(m));
    expect(await demoMain(['bogus'], {})).toBe(2);
    expect(await demoMain([], {})).toBe(2);
    expect(await demoMain(['load', '--bogus'], {})).toBe(2);
    expect(await demoMain(['status', '--replace'], {})).toBe(2);
    expect(await demoMain(['remove', 'extra'], {})).toBe(2);
    expect(errors.every((e) => e.startsWith('Usage: demo-catalog'))).toBe(true);
  });

  it('the production guard runs before the arguments are read', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((m: string) => void errors.push(m));
    expect(await demoMain(['load', '--bogus'], { NODE_ENV: 'production' })).toBe(1);
    expect(errors).toEqual(['demo-catalog refuses to run in production']);
  });

  it('parses the flags each subcommand accepts', () => {
    expect(parseDemoArgs(['load'])).toEqual({ sub: 'load', flags: { replace: false, deleteDemoOrders: false } });
    expect(parseDemoArgs(['load', '--replace', '--delete-demo-orders'])).toEqual({
      sub: 'load',
      flags: { replace: true, deleteDemoOrders: true },
    });
    expect(parseDemoArgs(['remove', '--delete-demo-orders'])!.flags.deleteDemoOrders).toBe(true);
    expect(parseDemoArgs(['load', '--delete-demo-orders'])).toBeNull();
    expect(parseDemoArgs(['remove', '--replace'])).toBeNull();
    expect(parseDemoArgs(['status'])).toEqual({ sub: 'status', flags: { replace: false, deleteDemoOrders: false } });
  });
});

describe('defaultHomeSections', () => {
  it('reads the default home rows from the home_sections migration', () => {
    const rows = defaultHomeSections();
    expect(rows.map((r) => r.kind)).toEqual(['hero', 'trust', 'rooms', 'products', 'products']);
    expect(rows.map((r) => r.sortOrder)).toEqual([0, 1, 2, 3, 4]);
    expect(rows[0]).toEqual({ sortOrder: 0, kind: 'hero', titleHe: null, visible: true, config: { bannerIds: [] } });
    expect(rows[3]).toMatchObject({ titleHe: 'הנמכרים ביותר', config: { source: { kind: 'bestsellers' }, count: 4 } });
  });

  it('refuses a migration it cannot read', () => {
    expect(() => defaultHomeSections('SELECT 1;')).toThrow('No default home rows');
  });
});
