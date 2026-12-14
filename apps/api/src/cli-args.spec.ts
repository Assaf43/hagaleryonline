import { describe, expect, it } from 'vitest';
import { parseAdminArgs } from './cli-args.js';

describe('parseAdminArgs', () => {
  it('reads the known options', () => {
    expect(parseAdminArgs(['--email', 'a@example.test', '--name', 'A'])).toEqual({
      email: 'a@example.test',
      name: 'A',
    });
    expect(parseAdminArgs(['--dry-run'])).toEqual({ 'dry-run': true });
    expect(parseAdminArgs([])).toEqual({});
  });

  it('refuses a stray word and an unknown option', () => {
    expect(() => parseAdminArgs(['now'])).toThrow(/positional/i);
    expect(() => parseAdminArgs(['--email', 'a@example.test', 'extra'])).toThrow(/positional/i);
    expect(() => parseAdminArgs(['--force'])).toThrow(/unknown option/i);
  });
});
