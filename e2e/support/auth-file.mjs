import { readFileSync } from 'node:fs';

const NO_USER = 'auth file: no user line';

/**
 * Reads the staging basic-auth credentials from a curl config file (guide staging-auth-file.md): a line
 * `user = "name:password"` (or `user="..."`, `user = name:password`) or `-u name:password`. The password is everything
 * after the first ":" (it may hold ":" and "@"). Errors never echo the file's content or a line of it.
 * @param {string} path
 * @returns {{ username: string; password: string }}
 */
export function readHttpCredentials(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error('auth file: cannot read the file');
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const match = /^(?:user\s*=\s*|-u\s+|--user\s+)(.*)$/.exec(line);
    if (!match) continue;
    let value = match[1].trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    const colon = value.indexOf(':');
    if (colon <= 0 || colon === value.length - 1) break;
    return { username: value.slice(0, colon), password: value.slice(colon + 1) };
  }
  throw new Error(NO_USER);
}
