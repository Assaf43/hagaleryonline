import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { addFontPreloads, fontPreloads } from './font-preload';

// Task 7: the server render preloads exactly the Hebrew 400 and 700 files (the text and heading weights of the first
// paint), with the hashed names the build gave them.
describe('font preloads', () => {
  const built = [
    'assistant-hebrew-400-normal-W4E7U2NK.woff2',
    'assistant-hebrew-600-normal-5FRG3GTL.woff2',
    'assistant-hebrew-700-normal-CIMMGJQF.woff2',
    'assistant-latin-400-normal-252SOBRZ.woff2',
    'hero-2400.avif',
  ];

  it('picks the Hebrew 400 and 700 woff2 files under /static-media/', () => {
    expect(fontPreloads(built)).toEqual([
      '/static-media/assistant-hebrew-400-normal-W4E7U2NK.woff2',
      '/static-media/assistant-hebrew-700-normal-CIMMGJQF.woff2',
    ]);
    expect(fontPreloads([])).toEqual([]);
  });

  it('adds one preload link per file, as="font" type="font/woff2" crossorigin', () => {
    const doc = TestBed.inject(DOCUMENT);
    addFontPreloads(doc, fontPreloads(built));
    const links = [...doc.head.querySelectorAll('link[rel="preload"][as="font"]')];
    expect(links.map((l) => l.getAttribute('href'))).toEqual(fontPreloads(built));
    for (const l of links) {
      expect(l.getAttribute('type')).toBe('font/woff2');
      expect(l.hasAttribute('crossorigin')).toBe(true);
    }
    links.forEach((l) => l.remove());
  });
});
