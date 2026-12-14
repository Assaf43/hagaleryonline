/**
 * The post-run leak check of the staging perf scripts (lighthouse.mjs, flicker.mjs): every file the run wrote is
 * searched, byte for byte (videos and PNGs too), for the secrets (the Basic header value and the password). A hit
 * deletes every file the run wrote and sets exit code 1; nothing prints a secret or a matching line. Covered by
 * scripts/perf-leak-check.spec.mjs.
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Every file under `dir` (recursively) changed at or after `sinceMs`; [] when the folder does not exist.
 * @param {string} dir
 * @param {number} sinceMs
 * @returns {string[]} absolute paths
 */
export function filesWrittenSince(dir, sinceMs) {
  if (!existsSync(dir)) return [];
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesWrittenSince(path, sinceMs));
    else if (entry.isFile() && statSync(path).mtimeMs >= sinceMs) found.push(path);
  }
  return found;
}

/**
 * The files (directories are walked recursively) that contain one of the secrets. Empty secrets are ignored.
 * @param {string[]} paths
 * @param {string[]} secrets
 * @returns {string[]}
 */
export function filesWithSecrets(paths, secrets) {
  const needles = secrets.filter((s) => typeof s === 'string' && s.length > 0).map((s) => Buffer.from(s, 'utf8'));
  const hits = [];
  for (const path of expand(paths)) {
    const bytes = readFileSync(path);
    if (needles.some((needle) => bytes.includes(needle))) hits.push(path);
  }
  return hits;
}

/**
 * Runs the check over what the run wrote. On a hit: deletes every written file, prints only the count and sets
 * `process.exitCode = 1`.
 * @param {string[]} paths files (or folders) the run wrote
 * @param {string[]} secrets
 * @param {{ log?: (line: string) => void; error?: (line: string) => void }} [io]
 * @returns {boolean} true when clean
 */
export function leakCheck(paths, secrets, io = {}) {
  const log = io.log ?? ((line) => console.log(line));
  const error = io.error ?? ((line) => console.error(line));
  const files = expand(paths);
  const leaks = filesWithSecrets(files, secrets);
  if (leaks.length === 0) {
    log('leak check: clean');
    return true;
  }
  for (const file of files) rmSync(file, { force: true });
  error(`credentials found in ${leaks.length} output file(s); every file this run wrote was deleted`);
  process.exitCode = 1;
  return false;
}

/** @param {string[]} paths */
function expand(paths) {
  const files = [];
  for (const path of paths) {
    if (!existsSync(path)) continue;
    if (statSync(path).isDirectory()) files.push(...filesWrittenSince(path, 0));
    else files.push(path);
  }
  return files;
}
