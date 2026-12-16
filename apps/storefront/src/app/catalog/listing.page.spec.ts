import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { CategoryNode, ProductCard, ProductListResponse } from '@hg/models';
import { SEO_INDEXING } from '../core/server-tokens';
import { ListingPage } from './listing.page';
import { PAGE_SIZE } from './listing-state';

const card = (id: number): ProductCard => ({
  id,
  slug: `p${id}`,
  modelName: `MODEL${id}`,
  nameHe: `מוצר ${id}`,
  priceFrom: 100000,
  struckFrom: null,
  savingsFrom: null,
  discountPercent: null,
  memberPriceFrom: null,
  memberPriceFromRegular: null,
  hasPriceRange: false,
  swatches: [],
  image: null,
  fulfillment: 'in_stock',
  leadTimeDays: 14,
  isNew: false,
  hoverImage: null,
  badges: [],
});

const sofas = { id: 1, slug: 'sofas', nameHe: 'ספות', children: [] } as unknown as CategoryNode;

function list(from: number, count: number, total: number): ProductListResponse {
  return {
    items: Array.from({ length: count }, (_, i) => card(from + i)),
    total,
    facets: [],
  } as unknown as ProductListResponse;
}

describe('ListingPage load failure', () => {
  let http: HttpTestingController;
  let response: { status?: number };
  const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content');
  const ld = () => document.head.querySelectorAll('script#ld').length;

  beforeEach(() => {
    response = {};
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RESPONSE_INIT, useValue: response },
        { provide: SEO_INDEXING, useValue: true },
        provideRouter([{ path: 'category/:slug', component: ListingPage, data: { kind: 'category' } }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  /** Waits for the page's request to `url` (the router and the page load asynchronously). */
  async function request(url: string) {
    for (let i = 0; i < 100; i++) {
      const found = http.match((r) => r.url === url);
      if (found.length) return found[0];
      await new Promise((r) => setTimeout(r));
    }
    throw new Error(`no request to ${url}`);
  }

  async function openOk(harness: RouterTestingHarness) {
    const nav = harness.navigateByUrl('/category/sofas');
    (await request('/api/rooms')).flush([]);
    (await request('/api/categories')).flush([sofas]);
    (await request('/api/products')).flush(list(1, PAGE_SIZE, PAGE_SIZE * 2));
    await nav;
    await harness.fixture.whenStable();
  }

  it("shows the admin's header and width chips, and uses the intro as the description (D4)", async () => {
    const harness = await RouterTestingHarness.create();
    const nav = harness.navigateByUrl('/category/sofas?minWidth=180&maxWidth=219');
    (await request('/api/rooms')).flush([]);
    (await request('/api/categories')).flush([sofas]);
    (await request('/api/products')).flush({
      ...list(1, 2, 2),
      header: { introHe: 'ספות נוחות לכל סלון', image: null },
      widthBuckets: [
        { minWidth: null, maxWidth: 179, count: 1 },
        { minWidth: 180, maxWidth: 219, count: 1 },
      ],
    });
    await nav;
    await harness.fixture.whenStable();
    const el = harness.routeNativeElement as HTMLElement;
    expect(el.querySelector('hg-listing-header p.intro')!.textContent!.trim()).toBe('ספות נוחות לכל סלון');
    const chips = [...el.querySelectorAll<HTMLAnchorElement>('hg-width-chips a')];
    expect(chips.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'true']);
    expect(chips[1].getAttribute('href')).toBe('/category/sofas');
    expect(chips[0].getAttribute('href')).toBe('/category/sofas?maxWidth=179');
    const description = document.head.querySelector('meta[name="description"]')?.getAttribute('content');
    expect(description).toBe('ספות נוחות לכל סלון');
  });

  it('a failed first load answers 503, noindex and no ld+json', async () => {
    const harness = await RouterTestingHarness.create();
    const nav = harness.navigateByUrl('/category/sofas');
    (await request('/api/rooms')).flush([]);
    (await request('/api/categories')).flush([sofas]);
    (await request('/api/products')).flush({}, { status: 500, statusText: 'Server Error' });
    await nav;
    await harness.fixture.whenStable();
    expect(response.status).toBe(503);
    expect(robots()).toBe('noindex, follow');
    expect(ld()).toBe(0);
  });

  it('a failed "load more" leaves the page meta alone', async () => {
    const harness = await RouterTestingHarness.create();
    await openOk(harness);
    expect(response.status).toBeUndefined();
    expect(ld()).toBe(1);
    const title = document.title;
    const link = (harness.routeNativeElement as HTMLElement).querySelector<HTMLElement>('a.btn-secondary');
    expect(link).toBeTruthy();
    link!.click();
    (await request('/api/products')).flush({}, { status: 500, statusText: 'Server Error' });
    await harness.fixture.whenStable();
    expect(response.status).toBeUndefined();
    expect(document.title).toBe(title);
    expect(ld()).toBe(1);
  });
});

// Audit F-03 (WCAG 2.4.3) and F-04 (WCAG 4.1.3): in-page changes keep the focus somewhere useful and say what changed.
describe('ListingPage focus and announcements', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'category/:slug', component: ListingPage, data: { kind: 'category' } }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  async function request(url: string) {
    for (let i = 0; i < 100; i++) {
      const found = http.match((r) => r.url === url);
      if (found.length) return found[0];
      await new Promise((r) => setTimeout(r));
    }
    throw new Error(`no request to ${url}`);
  }

  async function open(harness: RouterTestingHarness, url: string, page: ProductListResponse) {
    const nav = harness.navigateByUrl(url);
    (await request('/api/rooms')).flush([]);
    (await request('/api/categories')).flush([sofas]);
    (await request('/api/products')).flush(page);
    await nav;
    await harness.fixture.whenStable();
    return harness.routeNativeElement as HTMLElement;
  }
  const live = (el: HTMLElement) => el.querySelector('#results-count')!.textContent!.trim();

  it('"load more" announces what was added and moves the focus to the first new card', async () => {
    const harness = await RouterTestingHarness.create();
    const el = await open(harness, '/category/sofas', list(1, PAGE_SIZE, PAGE_SIZE + 3));
    expect(live(el)).toBe(`נמצאו ${PAGE_SIZE + 3} מוצרים`);
    el.querySelector<HTMLElement>('.more a.btn-secondary')!.click();
    (await request('/api/products')).flush(list(PAGE_SIZE + 1, 3, PAGE_SIZE + 3));
    await harness.fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    expect(live(el)).toBe(`נטענו עוד 3 מוצרים (${PAGE_SIZE + 3} מתוך ${PAGE_SIZE + 3})`);
    // Audit A-06: the card titles (h3) sit under an h2, not straight under the h1.
    const h2 = el.querySelector('#products-title');
    expect(h2?.tagName).toBe('H2');
    expect(h2?.classList.contains('visually-hidden')).toBe(true);
    expect(el.querySelector('ul.product-grid')?.getAttribute('aria-labelledby')).toBe('products-title');
    const cards = el.querySelectorAll('ul.product-grid > li');
    expect(cards.length).toBe(PAGE_SIZE + 3);
    expect(cards[PAGE_SIZE].contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.tagName).toBe('A');
  });

  it('removing a filter chip keeps the focus on the chips, then on "סינון" when the last one goes', async () => {
    const harness = await RouterTestingHarness.create();
    const facets = [
      {
        code: 'fabric',
        labelHe: 'סוג בד',
        values: [
          { code: 'woven', labelHe: 'אריג', count: 2 },
          { code: 'velvet', labelHe: 'קטיפה', count: 1 },
        ],
      },
    ];
    const page = { ...list(1, 2, 2), facets } as unknown as ProductListResponse;
    const el = await open(harness, '/category/sofas?fabric=woven,velvet', page);
    const chips = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.active-filters .chip'));
    expect(chips().length).toBe(2);
    chips()[0].focus();
    chips()[0].click();
    (await request('/api/products')).flush(page);
    await harness.fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    expect(chips().length).toBe(1);
    expect(document.activeElement).toBe(chips()[0]);
    chips()[0].click();
    (await request('/api/products')).flush(page);
    await harness.fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    expect(chips().length).toBe(0);
    expect(document.activeElement).toBe(el.querySelector('button.btn-filter'));
  });
});

// Audit F-02 (WCAG 2.4.3, 4.1.2): the panel said aria-modal but Tab / Shift+Tab reached the page behind it. A native
// modal <dialog> (showModal) makes the page inert; the real-browser trap is checked by e2e/a11y keyboard.spec.ts.
describe('ListingPage filters panel', () => {
  let http: HttpTestingController;
  const proto = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
  const native = { showModal: proto.showModal, close: proto.close };
  let modal = 0;

  beforeEach(() => {
    modal = 0;
    proto.showModal = function (this: HTMLDialogElement) {
      modal++;
      this.setAttribute('open', '');
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'category/:slug', component: ListingPage, data: { kind: 'category' } }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    proto.showModal = native.showModal;
    proto.close = native.close;
    document.body.classList.remove('no-scroll');
  });

  async function openPage() {
    const h = await RouterTestingHarness.create();
    const nav = h.navigateByUrl('/category/sofas');
    const take = async (url: string) => {
      for (let i = 0; i < 100; i++) {
        const found = http.match((r) => r.url === url);
        if (found.length) return found[0];
        await new Promise((r) => setTimeout(r));
      }
      throw new Error(`no request to ${url}`);
    };
    (await take('/api/rooms')).flush([]);
    (await take('/api/categories')).flush([sofas]);
    (await take('/api/products')).flush(list(1, 2, 2));
    await nav;
    await h.fixture.whenStable();
    return { h, el: h.routeNativeElement as HTMLElement };
  }
  it('opens as a native modal dialog and gives the focus back to "סינון" on close', async () => {
    const { h, el } = await openPage();
    const panel = el.querySelector('#filters')!;
    expect(panel.tagName).toBe('DIALOG');
    expect(panel.hasAttribute('aria-modal')).toBe(false);
    expect(el.querySelector('.filters-backdrop')).toBeNull();
    const button = el.querySelector<HTMLButtonElement>('button.btn-filter')!;
    button.focus();
    button.click();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(modal).toBe(1);
    expect(panel.hasAttribute('open')).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.classList.contains('no-scroll')).toBe(true);
    // The page behind a modal dialog is inert, so its live region is silent: the panel has its own.
    const live = panel.querySelector('[aria-live="polite"]');
    expect(live?.textContent?.trim()).toBe('נמצאו 2 מוצרים');
    el.querySelector<HTMLButtonElement>('#filters .drawer-close')!.click();
    h.fixture.detectChanges();
    expect(panel.hasAttribute('open')).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.body.classList.contains('no-scroll')).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it('Escape and a click on the backdrop close it', async () => {
    const { h, el } = await openPage();
    const panel = el.querySelector<HTMLElement>('#filters')!;
    const button = el.querySelector<HTMLButtonElement>('button.btn-filter')!;
    button.click();
    h.fixture.detectChanges();
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    h.fixture.detectChanges();
    expect(panel.hasAttribute('open')).toBe(false);
    button.click();
    h.fixture.detectChanges();
    expect(panel.hasAttribute('open')).toBe(true);
    // The dialog box itself is the backdrop area; its content sits in .filters-panel.
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    h.fixture.detectChanges();
    expect(panel.hasAttribute('open')).toBe(false);
  });
});
