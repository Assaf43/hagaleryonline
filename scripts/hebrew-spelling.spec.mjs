// One spelling of the Hebrew abbreviation for e-mail across the UI and the audit labels (9d-1 minor): with the
// Hebrew gershayim (U+05F4), as the storefront already writes it, never with an ASCII double quote.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const DIRS = ['apps/storefront/src', 'apps/admin/src', 'apps/api/src', 'apps/api/test', 'libs/shared/models/src'];
const ASCII = /דוא\\?"ל/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'generated') continue;
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|html|mjs)$/.test(name)) yield path;
  }
}

describe('Hebrew spelling', () => {
  it('writes דוא״ל with gershayim everywhere', () => {
    const found = [];
    for (const dir of DIRS)
      for (const path of files(join(root, dir)))
        readFileSync(path, 'utf8')
          .split('\n')
          .forEach((line, i) => ASCII.test(line) && found.push(`${relative(root, path)}:${i + 1}`));
    expect(found).toEqual([]);
  });
});
