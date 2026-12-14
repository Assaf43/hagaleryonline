import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readHttpCredentials } from '../e2e/support/auth-file.mjs';

// The staging basic-auth file (a curl config, guide staging-auth-file.md) read by the a11y and perf runs.
const dir = mkdtempSync(join(tmpdir(), 'a11y-auth-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const file = (content) => {
  const path = join(dir, `auth-${n++}.txt`);
  writeFileSync(path, content);
  return path;
};

describe('readHttpCredentials', () => {
  it('reads a curl config line user = "name:password", the password may hold ":" and "@"', () => {
    expect(readHttpCredentials(file('# staging gate\nuser = "nesto:p@ss:w"\n'))).toEqual({
      username: 'nesto',
      password: 'p@ss:w',
    });
  });

  it('reads the -u name:password form', () => {
    expect(readHttpCredentials(file('-u nesto:x\n'))).toEqual({ username: 'nesto', password: 'x' });
  });

  it('accepts Windows line ends and user="..." without spaces', () => {
    expect(readHttpCredentials(file('silent\r\nuser="nesto:a b"\r\n'))).toEqual({ username: 'nesto', password: 'a b' });
  });

  it('undoes the curl escapes \\\\ and \\" inside a quoted value', () => {
    expect(readHttpCredentials(file('user = "nesto:a\\\\b\\"c"\n'))).toEqual({ username: 'nesto', password: 'a\\b"c' });
    expect(readHttpCredentials(file('user = "nesto:end\\\\"\n'))).toEqual({ username: 'nesto', password: 'end\\' });
    // unquoted values are taken as they are
    expect(readHttpCredentials(file('-u nesto:a\\\\b\n'))).toEqual({ username: 'nesto', password: 'a\\\\b' });
  });

  it('throws without echoing the file when there is no user line', () => {
    const secret = 'pass = "nesto:very-secret-1"';
    expect(() => readHttpCredentials(file(`${secret}\n`))).toThrow('auth file: no user line');
    try {
      readHttpCredentials(file(`${secret}\n`));
    } catch (error) {
      expect(String(error.message)).not.toContain('very-secret-1');
      expect(String(error.message)).not.toContain(secret);
    }
  });

  it('throws on a user line without a password, without echoing it', () => {
    try {
      readHttpCredentials(file('user = "nesto-only-name"\n'));
      expect.unreachable();
    } catch (error) {
      expect(error.message).toBe('auth file: no user line');
      expect(error.message).not.toContain('nesto-only-name');
    }
  });

  it('throws on a missing file without the path content', () => {
    expect(() => readHttpCredentials(join(dir, 'missing.txt'))).toThrow(/^auth file: cannot read/);
  });
});
