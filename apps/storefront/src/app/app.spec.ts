import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { BRAND } from '@hg/models';
import type { CategoryNode, RoomMenuItem, SiteContentView } from '@hg/models';
import { App } from './app';

const site: SiteContentView = {
  supportPhone: '',
  supportEmail: '',
  whatsapp: '',
  shippingHtml: '',
  accessibilityCoordinator: null,
  announcement: null,
  footerPages: [],
};

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
  });

  it('renders the header with the wordmark, theme switch and a menu built from the API', async () => {
    const fixture = TestBed.createComponent(App);
    const http = TestBed.inject(HttpTestingController);
    const rooms: RoomMenuItem[] = [
      { slug: 'living-room', nameHe: 'סלון', categories: [{ slug: 'sofas', nameHe: 'ספות' }] },
    ];
    const categories: CategoryNode[] = [{ slug: 'sofas', nameHe: 'ספות', children: [] }];
    http.expectOne('/api/rooms').flush(rooms);
    http.expectOne('/api/categories').flush(categories);
    http.expectOne('/api/content/site').flush(site);
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.logo')?.textContent).toContain(BRAND.name);
    expect(el.querySelector('hg-theme-toggle button')).toBeTruthy();
    expect(el.querySelector('a[href="/room/living-room"]')?.textContent).toContain('סלון');
    expect(el.querySelector('.nav-desktop a[href="/category/sofas"]')?.textContent).toContain('ספות');
    expect(el.querySelector('main#main')).toBeTruthy();
    // The header reads the cart once it has rendered in the browser (CRT-01).
    http.expectOne('/api/cart').flush({ lines: [], itemCount: 0, subtotal: 0, notices: [] });
    // ... and the customer session, for the account icon (ACC-01).
    http.expectOne('/api/account/me').flush(null);
    http.verify();
  });

  it('shows the favorites count in the header only after rendering in the browser (CMP-01)', async () => {
    localStorage.setItem('hg.favorites', '[4,2]');
    const fixture = TestBed.createComponent(App);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rooms').flush([]);
    http.expectOne('/api/categories').flush([]);
    http.expectOne('/api/content/site').flush(site);
    await fixture.whenStable();
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href="/favorites"]')!;
    // Named by its own text (WCAG 2.5.3), so the name holds the visible count.
    expect(link.hasAttribute('aria-label')).toBe(false);
    expect(link.textContent?.replace(/\s+/g, ' ').trim()).toBe('המועדפים שלי, פריטים: 2');
    expect(link.querySelector('.count')?.textContent?.trim()).toBe('2');
    localStorage.clear();
  });

  it('puts the skip link first, and shows the static strip only while no announcement is live', async () => {
    const fixture = TestBed.createComponent(App);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rooms').flush([]);
    http.expectOne('/api/categories').flush([]);
    http.expectOne('/api/content/site').flush({
      ...site,
      announcement: { id: 1, version: 1, textHe: 'מבצע', linkUrl: null, linkLabelHe: null },
    });
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const focusable = el.querySelectorAll<HTMLElement>('a[href], button');
    expect(focusable[0].classList.contains('skip-link')).toBe(true);
    expect(el.querySelector('.bar')).toBeTruthy();
    expect(el.querySelector('.announce')).toBeNull();
  });

  it('shows the static strip when there is no announcement', async () => {
    const fixture = TestBed.createComponent(App);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rooms').flush([]);
    http.expectOne('/api/categories').flush([]);
    http.expectOne('/api/content/site').flush(site);
    await fixture.whenStable();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.announce')).toBeTruthy();
  });

  it('shows neither the bar nor the static strip after the visitor closes the live announcement', async () => {
    const fixture = TestBed.createComponent(App);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rooms').flush([]);
    http.expectOne('/api/categories').flush([]);
    http.expectOne('/api/content/site').flush({
      ...site,
      announcement: { id: 1, version: 1, textHe: 'מבצע', linkUrl: null, linkLabelHe: null },
    });
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.bar button')!.click();
    fixture.detectChanges();
    expect(el.querySelector('.bar')).toBeNull();
    expect(el.querySelector('.announce')).toBeNull();
    document.cookie = 'hg-ann=; Max-Age=0; Path=/';
  });
});

// "דילוג לתוכן" was href="#main", which resolves against <base href="/">: on any page but home it went to the home
// page (found by e2e/a11y/keyboard.spec.ts, WCAG 2.4.1). The href carries the current path (server render too) and a
// click moves the focus in code.
describe('App skip link', () => {
  it('points at #main on the current page and moves the focus there', async () => {
    @Component({ template: '<h1>room</h1>' })
    class Room {}
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'room/:slug', component: Room }]),
      ],
    });
    const fixture = TestBed.createComponent(App);
    document.body.append(fixture.nativeElement);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rooms').flush([]);
    http.expectOne('/api/categories').flush([]);
    http.expectOne('/api/content/site').flush(site);
    await TestBed.inject(Router).navigateByUrl('/room/living-room?x=1');
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const skip = el.querySelector<HTMLAnchorElement>('a.skip-link')!;
    expect(skip.getAttribute('href')).toBe('/room/living-room?x=1#main');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    skip.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el.querySelector('main#main'));
    fixture.nativeElement.remove();
  });
});

// A-04: after a client-side navigation to another page the focus goes to its h1, so a screen reader announces the
// new page; the first load and query-only changes (filters, sort) leave the focus alone.
describe('App focus after navigation', () => {
  it('focuses the new page h1 on a path change only', async () => {
    @Component({ template: '<h1>first</h1><button id="b">x</button>' })
    class First {}
    @Component({ template: '<h1>second</h1><button id="c">y</button>' })
    class Second {}
    @Component({ template: '<p>loading</p>' })
    class Third {}
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', component: First },
          { path: 'second', component: Second },
          { path: 'third', component: Third },
        ]),
      ],
    });
    const fixture = TestBed.createComponent(App);
    document.body.append(fixture.nativeElement);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rooms').flush([]);
    http.expectOne('/api/categories').flush([]);
    http.expectOne('/api/content/site').flush(site);
    const router = TestBed.inject(Router);
    const el = fixture.nativeElement as HTMLElement;
    const go = async (url: string) => {
      await router.navigateByUrl(url);
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
    };
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

    await go('/');
    expect(document.activeElement?.tagName).not.toBe('H1');
    el.querySelector<HTMLButtonElement>('#b')!.focus();
    await go('/?sort=x');
    expect(document.activeElement?.id).toBe('b');
    await go('/second');
    const h1 = el.querySelector('main h1')!;
    expect(h1.textContent).toBe('second');
    expect(document.activeElement).toBe(h1);
    expect(h1.getAttribute('tabindex')).toBe('-1');
    // review 9d-2: a fragment on the same page (a banner link to "#products") is not a page change
    el.querySelector<HTMLButtonElement>('#c')!.focus();
    await go('/second#products');
    expect(document.activeElement?.id).toBe('c');
    // a page whose h1 is not rendered yet: the focus goes to <main>, never stays on a removed link
    await go('/third');
    expect(document.activeElement).toBe(el.querySelector('main'));
    fixture.nativeElement.remove();
  });
});
