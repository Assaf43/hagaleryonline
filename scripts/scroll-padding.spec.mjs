// Audit F-01 (WCAG 2.4.11): focused elements must not end up under the sticky header or the sticky buy bar.
// The header writes --header-block-size on <html> (layout/site-header.ts); the storefront styles turn it into
// scroll padding, so browsers scroll a focused element clear of both bars.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../apps/storefront/src/styles/_components.scss', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
  '',
);

describe('storefront scroll padding', () => {
  it('keeps the sticky header height free at the top', () => {
    expect(css).toMatch(/html\s*\{[^}]*scroll-padding-block-start:\s*calc\(var\(--header-block-size,\s*0px\)/);
  });

  it('keeps the sticky buy bar free at the bottom while it is shown', () => {
    expect(css).toMatch(/html:has\(body\.has-sticky-buy-bar\)\s*\{[^}]*scroll-padding-block-end:/);
  });
});
