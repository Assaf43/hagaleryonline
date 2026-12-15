// Audit F-09 (WCAG 2.4.7, 1.4.11): the active option of the storefront comboboxes (header search, checkout locality)
// was marked only by a background ~1.1:1 against the panel. Each active option must carry the focus ring (the colour
// the tokens spec holds at >= 3:1 on every surface in both themes). The Playwright keyboard spec measures it in a
// real browser; this keeps the rule from being dropped in a style edit.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The declarations of every rule whose selector list contains `selector`, joined (null when there is none). */
function ruleBody(css, selector) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const bodies = [];
  for (const [, selectors, body] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selectors.split(',').some((s) => s.trim() === selector)) bodies.push(body);
  }
  return bodies.length ? bodies.join('\n') : null;
}

const RING = /outline:\s*var\(--focus-ring-width\)\s+solid\s+var\(--color-focus-ring\)/;

describe('combobox active option (audit F-09)', () => {
  it('header search: the active row has the focus ring', () => {
    const body = ruleBody(read('apps/storefront/src/app/layout/search-box.scss'), 'li.active .row');
    expect(body).not.toBeNull();
    expect(body).toMatch(RING);
  });

  it('checkout locality: the active option has the focus ring', () => {
    const body = ruleBody(read('apps/storefront/src/app/checkout/locality-field.ts'), 'li.active');
    expect(body).not.toBeNull();
    expect(body).toMatch(RING);
  });
});
