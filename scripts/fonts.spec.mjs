// Task 7: Assistant in two subsets only. The fontsource CSS also declared latin-ext, whose range includes ₪ (U+20AA)
// like the Hebrew face; the later face wins an overlap, so every price pulled a latin-ext file (9 font requests on
// the 9d-1 home). Hebrew + Latin cover the site; woff2 only; swap so text shows at once.
import { describe, expect, it } from 'vitest';
import { compile } from 'sass';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('Assistant font faces', () => {
  const css = compile(`${root}libs/shared/styles/_fonts.scss`, { loadPaths: [`${root}node_modules`] }).css;
  const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map((m) => m[1]);
  const src = (f) => /url\(["']?([^"')]+)/.exec(f)?.[1] ?? '';

  it('declares Hebrew and Latin for 400, 600, 700 and 800, and nothing else', () => {
    const names = faces.map((f) => src(f).replace(/^.*\//, '')).sort();
    const want = ['hebrew', 'latin']
      .flatMap((s) => [400, 600, 700, 800].map((w) => `assistant-${s}-${w}-normal.woff2`))
      .sort();
    expect(names).toEqual(want);
  });

  it('every face is woff2 only, swap, and the Hebrew range holds ₪', () => {
    for (const f of faces) {
      expect(f).toMatch(/font-display:\s*swap/);
      expect(f).not.toMatch(/\.woff["')]/);
      expect(f).toMatch(/unicode-range/);
    }
    for (const f of faces.filter((f) => src(f).includes('hebrew'))) expect(f).toMatch(/U\+20AA/);
    for (const f of faces.filter((f) => src(f).includes('latin'))) expect(f).not.toMatch(/U\+20A[0-9A-F]-/);
  });
});
