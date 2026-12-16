import { TestBed } from '@angular/core/testing';
import type { ListingHeaderView } from '@hg/models';
import { introDescription } from './listing-heading';
import { ListingHeader } from './listing-header';

describe('ListingHeader (D4)', () => {
  function render(header: ListingHeaderView | null, count: string | null = '12 מוצרים') {
    const fixture = TestBed.createComponent(ListingHeader);
    fixture.componentRef.setInput('title', 'ספות');
    fixture.componentRef.setInput('count', count);
    fixture.componentRef.setInput('header', header);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const photo = { url: '/media/content/x-960.webp', altHe: '', srcset: '/media/content/x-960.webp 960w' };

  it('shows the photo (eager, decorative) beside the title, count and intro', () => {
    const el = render({ introHe: 'ספות לכל סלון', image: photo });
    expect(el.querySelector('.hero')).not.toBeNull();
    expect(el.querySelector('h1')!.textContent!.trim()).toBe('ספות');
    expect(el.querySelector('.count')!.textContent!.trim()).toBe('12 מוצרים');
    expect(el.querySelector('p.intro')!.textContent!.trim()).toBe('ספות לכל סלון');
    const img = el.querySelector('.hero-photo img')!;
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('loading')).toBe('eager');
    expect(img.getAttribute('fetchpriority')).toBe('high');
  });

  it('with an intro only keeps the compact title and adds the paragraph', () => {
    const el = render({ introHe: 'כורסאות נוחות', image: null });
    expect(el.querySelector('.hero')).toBeNull();
    expect(el.querySelector('.page-title h1')).not.toBeNull();
    expect(el.querySelector('p.intro')!.textContent!.trim()).toBe('כורסאות נוחות');
  });

  it("with nothing set shows only today's title row", () => {
    const el = render(null, null);
    expect(el.querySelector('.hero, p.intro, img')).toBeNull();
    expect(el.querySelector('.page-title h1')!.textContent!.trim()).toBe('ספות');
    expect(el.querySelector('.count')).toBeNull();
  });
});

describe('introDescription', () => {
  it('keeps a short intro whole and cuts a long one on a word boundary with an ellipsis', () => {
    expect(introDescription('ספות לכל סלון')).toBe('ספות לכל סלון');
    const long = Array.from({ length: 60 }, (_, i) => `מילה${i}`).join(' ');
    const cut = introDescription(long);
    expect(cut.length).toBeLessThanOrEqual(160);
    expect(cut.endsWith('…')).toBe(true);
    expect(long.startsWith(cut.slice(0, -1))).toBe(true);
    expect(cut.at(-2)).not.toBe(' ');
  });
});
