import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { filesWithSecrets, filesWrittenSince, leakCheck } from '../e2e/perf/leak-check.mjs';

// The post-run leak check shared by e2e/perf/lighthouse.mjs and e2e/perf/flicker.mjs. Fake credentials only.
const PASSWORD = 'fake-pass-Zq7';
const BASIC = Buffer.from(`nesto:${PASSWORD}`).toString('base64');
const SECRETS = [BASIC, PASSWORD];

const root = mkdtempSync(join(tmpdir(), 'perf-leak-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => {
  process.exitCode = undefined;
});
let n = 0;
const runDir = (files) => {
  const dir = join(root, `run-${n++}`);
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  return dir;
};
const quiet = () => {
  const lines = { log: [], error: [] };
  return { lines, io: { log: (l) => lines.log.push(l), error: (l) => lines.error.push(l) } };
};

describe('filesWithSecrets', () => {
  it('finds the password or the Basic value in text and binary files, in sub-folders', () => {
    const bin = Buffer.concat([Buffer.from([0, 1, 2, 255]), Buffer.from(BASIC), Buffer.from([0])]);
    const dir = runDir({
      'clean.json': '{"a":1}',
      'pw.md': `oops ${PASSWORD}`,
      'video-tmp/frame.png': bin,
    });
    const hits = filesWithSecrets([dir], SECRETS).map((p) => p.slice(dir.length + 1).replaceAll('\\', '/'));
    expect(hits.sort()).toEqual(['pw.md', 'video-tmp/frame.png']);
  });

  it('ignores empty secrets and missing paths', () => {
    const dir = runDir({ 'a.txt': 'anything' });
    expect(filesWithSecrets([dir, join(dir, 'missing')], ['', undefined])).toEqual([]);
  });
});

describe('leakCheck', () => {
  it('clean: keeps the files, logs clean, leaves the exit code alone', () => {
    const dir = runDir({ 'summary.json': '{}', 'sub/strip.png': Buffer.from([1, 2, 3]) });
    const { lines, io } = quiet();
    expect(leakCheck([dir], SECRETS, io)).toBe(true);
    expect(lines.log).toEqual(['leak check: clean']);
    expect(existsSync(join(dir, 'sub/strip.png'))).toBe(true);
    expect(process.exitCode).toBeUndefined();
  });

  it('a hit deletes every written file, sets exit code 1 and never prints a secret', () => {
    const dir = runDir({ 'summary.json': '{}', 'run-1.json': `{"h":"Basic ${BASIC}"}` });
    const { lines, io } = quiet();
    expect(leakCheck([join(dir, 'summary.json'), join(dir, 'run-1.json')], SECRETS, io)).toBe(false);
    expect(existsSync(join(dir, 'summary.json'))).toBe(false);
    expect(existsSync(join(dir, 'run-1.json'))).toBe(false);
    expect(process.exitCode).toBe(1);
    const printed = [...lines.log, ...lines.error].join('\n');
    expect(printed).toMatch(/credentials found in 1 output file/);
    expect(printed).not.toContain(PASSWORD);
    expect(printed).not.toContain(BASIC);
  });
});

describe('filesWrittenSince', () => {
  it('lists files changed at or after the start, recursively, and [] for a missing folder', () => {
    const dir = runDir({ 'old.json': 'x', 'new.json': 'y', 'video-tmp/v.webm': 'z' });
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(dir, 'old.json'), old, old);
    const since = Date.now() - 10_000;
    const names = filesWrittenSince(dir, since).map((p) => p.slice(dir.length + 1).replaceAll('\\', '/'));
    expect(names.sort()).toEqual(['new.json', 'video-tmp/v.webm']);
    expect(filesWrittenSince(join(dir, 'missing'), 0)).toEqual([]);
  });
});
