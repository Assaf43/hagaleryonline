// Audit F-10 (WCAG 2.4.7, 1.4.11): admin Material buttons showed focus only by a 12 % state layer (≈1.25:1).
// The admin theme turns on Material's strong focus indicators, drawn with the brand focus-ring tokens
// (the tokens spec checks that ring against the backgrounds in both themes).
import { describe, expect, it } from 'vitest';
import { compile } from 'sass';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('admin focus indicators', () => {
  const css = compile(`${root}apps/admin/src/styles.scss`, { loadPaths: [`${root}node_modules`], quietDeps: true }).css;

  it('enables Material strong focus indicators with the focus-ring tokens', () => {
    expect(css).toMatch(/--mat-focus-indicator-border-color:\s*var\(--color-focus-ring\)/);
    expect(css).toMatch(/--mat-focus-indicator-border-width:\s*var\(--focus-ring-width\)/);
    expect(css).toMatch(/--mat-focus-indicator-display:\s*block/);
  });
});
