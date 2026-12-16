import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { WidthBucket } from '@hg/models';
import { emptyState, parseListing } from './listing-state';
import { WidthChips, widthChips } from './width-chips';

const BUCKETS: WidthBucket[] = [
  { minWidth: null, maxWidth: 179, count: 3 },
  { minWidth: 180, maxWidth: 219, count: 5 },
  { minWidth: 260, maxWidth: null, count: 2 },
];

describe('widthChips (D4)', () => {
  it('links each chip to its width range, keeping the other filters and dropping the page', () => {
    const state = parseListing({ color: 'beige', sort: 'price_asc', page: '3' });
    const chips = widthChips(state, BUCKETS);
    expect(chips.map((c) => [c.minWidth, c.maxWidth, c.count, c.current])).toEqual([
      [null, 179, 3, false],
      [180, 219, 5, false],
      [260, null, 2, false],
    ]);
    expect(chips[1].params).toEqual({ color: 'beige', minWidth: '180', maxWidth: '219', sort: 'price_asc' });
    expect(chips[0].params).toEqual({ color: 'beige', maxWidth: '179', sort: 'price_asc' });
  });

  it('marks the chip the URL holds, and its link clears the width', () => {
    const state = parseListing({ minWidth: '180', maxWidth: '219', color: 'gray' });
    const chips = widthChips(state, BUCKETS);
    expect(chips.map((c) => c.current)).toEqual([false, true, false]);
    expect(chips[1].params).toEqual({ color: 'gray' });
    // A hand-typed range that is not a chip marks none.
    expect(widthChips(parseListing({ minWidth: '180' }), BUCKETS).some((c) => c.current)).toBe(false);
  });

  it("keeps the page's own default sort out of the link", () => {
    expect(widthChips(emptyState('newest'), BUCKETS, 'newest')[2].params).toEqual({ minWidth: '260' });
  });
});

describe('WidthChips', () => {
  function render(buckets: WidthBucket[], query: Record<string, string> = {}) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(WidthChips);
    fixture.componentRef.setInput('chips', widthChips(parseListing(query), buckets));
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

  it('renders a labelled group of links with Hebrew labels, the numbers isolated', () => {
    const el = render(BUCKETS, { minWidth: '180', maxWidth: '219' });
    const group = el.querySelector('[role="group"]')!;
    expect(el.querySelector(`#${group.getAttribute('aria-labelledby')}`)!.textContent!.trim()).toBe('רוחב');
    const links = [...el.querySelectorAll('a')];
    expect(links.map(text)).toEqual(['עד 179 ס״מ 3', '180–219 ס״מ 5', '260 ס״מ ומעלה 2']);
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'true', null]);
    expect(links[0].querySelector('bdi')!.textContent).toBe('179');
    expect(links[1].getAttribute('href')).toBe('/');
    expect(links[2].getAttribute('href')).toBe('/?minWidth=260');
  });

  it('renders nothing without chips', () => {
    expect(render([]).querySelector('[role="group"]')).toBeNull();
  });
});
