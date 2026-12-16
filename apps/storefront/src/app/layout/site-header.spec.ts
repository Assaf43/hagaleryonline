import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { CartStore } from '../core/cart.store';
import { cartLine, cartView } from '../core/cart.testing';
import { customerMe } from '../account/account.testing';
import { MenuData } from './menu-data';
import { SiteHeader } from './site-header';
import type { RoomMenuItem } from '@hg/models';

describe('SiteHeader cart button', () => {
  function setup(platform: 'browser' | 'server' = 'browser') {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: platform },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SiteHeader);
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, http, cart: () => el.querySelector<HTMLButtonElement>('button.cart')! };
  }

  /** The button's name comes from its own text (no aria-label), so it always contains the visible count (WCAG 2.5.3). */
  function nameOf(button: HTMLElement): string {
    expect(button.hasAttribute('aria-label')).toBe(false);
    return (button.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  it('loads the cart after the first render and shows the count badge', async () => {
    const { fixture, http, cart } = setup();
    fixture.detectChanges();
    // Not yet hydrated: no count.
    expect(nameOf(cart())).toBe('סל הקניות, ריק');
    expect(cart().querySelector('.count')).toBeNull();

    await fixture.whenStable();
    http.expectOne('/api/cart').flush(cartView([cartLine(1, 2), cartLine(2, 1)]));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(nameOf(cart())).toBe('סל הקניות, פריטים: 3');
    expect(cart().querySelector('.count')?.textContent?.trim()).toBe('3');
  });

  it('shows no badge for an empty cart', async () => {
    const { fixture, http, cart } = setup();
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/cart').flush(cartView());
    await fixture.whenStable();
    fixture.detectChanges();
    expect(nameOf(cart())).toBe('סל הקניות, ריק');
    expect(cart().querySelector('.count')).toBeNull();
  });

  it('opens the mini cart', async () => {
    const { fixture, http, cart } = setup();
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/cart').flush(cartView());
    cart().click();
    expect(TestBed.inject(CartStore).miniCartOpen()).toBe(true);
  });

  it('the server render never reads the cart', async () => {
    const { fixture, http, cart, el } = setup('server');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    http.expectNone('/api/cart');
    expect(nameOf(cart())).toBe('סל הקניות, ריק');
    expect(el.querySelector('button.cart .count')).toBeNull();
  });
});

describe('SiteHeader account icon', () => {
  function setup(platform: 'browser' | 'server' = 'browser') {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: platform },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SiteHeader);
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, http, link: () => el.querySelector<HTMLAnchorElement>('a.account')! };
  }

  it('shows "התחברות" to a signed-out visitor, linking to /account', async () => {
    const { fixture, http, link } = setup();
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne('/api/account/me').flush(null);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(link().getAttribute('aria-label')).toBe('התחברות');
    expect(link().getAttribute('href')).toBe('/account');
    expect(link().querySelector('svg')).not.toBeNull();
  });

  it('shows "החשבון שלי" only after hydration, once the session answers', async () => {
    const { fixture, http, link } = setup();
    fixture.detectChanges();
    // Before hydration the markup is the signed-out one, the same as the server render.
    expect(link().getAttribute('aria-label')).toBe('התחברות');
    await fixture.whenStable();
    http.expectOne('/api/account/me').flush(customerMe());
    await fixture.whenStable();
    fixture.detectChanges();
    expect(link().getAttribute('aria-label')).toBe('החשבון שלי');
    expect(link().getAttribute('href')).toBe('/account/orders');
  });

  it('the server render never reads the session and shows the signed-out icon', async () => {
    const { fixture, http, link } = setup('server');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    http.expectNone('/api/account/me');
    expect(link().getAttribute('aria-label')).toBe('התחברות');
  });
});

// Design round D4 (spec §6.6): one menu item per room, each with its own mega-menu, then "מבצעים" and "חדש".
// Audit F-03.3 (WCAG 2.4.3): Escape inside a mega-menu closes it and returns the focus to that room's button.
describe('SiteHeader room menu', () => {
  const ROOMS = [
    {
      slug: 'living-room',
      nameHe: 'סלון',
      categories: [
        { slug: 'sofas', nameHe: 'ספות' },
        { slug: 'armchairs', nameHe: 'כורסאות' },
      ],
      image: { url: '/media/content/room-960.webp', altHe: '' },
    },
    { slug: 'bedroom', nameHe: 'חדר שינה', categories: [{ slug: 'beds', nameHe: 'מיטות' }], image: null },
  ] satisfies RoomMenuItem[];

  let wide: HTMLStyleElement;
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    wide?.remove();
    document.body.querySelectorAll('hg-site-header, div[ng-version]').forEach((n) => n.remove());
  });

  async function setup(rooms: RoomMenuItem[] = ROOMS, hover = false) {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    TestBed.inject(MenuData).rooms.set(rooms);
    TestBed.inject(MenuData).categories.set([{ slug: 'sofas', nameHe: 'ספות', children: [] }]);
    const fixture = TestBed.createComponent(SiteHeader);
    document.body.append(fixture.nativeElement);
    // The test window is narrower than the desktop breakpoint, where the desktop nav is not displayed (not focusable).
    wide = document.head.appendChild(document.createElement('style'));
    wide.textContent = '.nav-desktop { display: block !important; }';
    vi.stubGlobal('matchMedia', () => ({ matches: hover }));
    fixture.detectChanges();
    await fixture.whenStable();
    http.match(() => true).forEach((r) => r.flush(null, { status: 204, statusText: 'No Content' }));
    const el = fixture.nativeElement as HTMLElement;
    const nav = el.querySelector<HTMLElement>('nav.nav-desktop')!;
    const button = (slug: string) => el.querySelector<HTMLButtonElement>(`#nav-room-${slug}`)!;
    const panel = (slug: string) => el.querySelector<HTMLElement>(`#mega-${slug}`)!;
    return { fixture, el, nav, button, panel };
  }

  it('shows one button per room in order, then "מבצעים" and "חדש", and no furniture-type links', async () => {
    const { nav } = await setup();
    const buttons = [...nav.querySelectorAll<HTMLButtonElement>('button.nav-room')];
    expect(buttons.map((b) => b.textContent!.trim())).toEqual(['סלון', 'חדר שינה']);
    expect(buttons.map((b) => b.getAttribute('aria-controls'))).toEqual(['mega-living-room', 'mega-bedroom']);
    const links = [...nav.querySelectorAll<HTMLAnchorElement>('.nav-row > a.nav-link')];
    expect(links.map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['מבצעים', '/sale'],
      ['חדש', '/new'],
    ]);
    expect(nav.querySelector('button.nav-rooms')).toBeNull();
  });

  it('with no rooms shows only "מבצעים" and "חדש"', async () => {
    const { nav } = await setup([]);
    expect(nav.querySelectorAll('button.nav-room')).toHaveLength(0);
    expect(nav.querySelectorAll('.nav-row > a.nav-link')).toHaveLength(2);
  });

  it('lists the room\'s furniture types, the "all" link and, with a photo only, the promo tile', async () => {
    const { panel } = await setup();
    const living = panel('living-room');
    expect([...living.querySelectorAll('.mega-types li a')].map((a) => a.getAttribute('href'))).toEqual([
      '/category/sofas',
      '/category/armchairs',
    ]);
    expect(living.querySelector('a.mega-all')!.textContent!.trim()).toBe('לכל המוצרים לסלון');
    const promo = living.querySelector<HTMLAnchorElement>('a.mega-promo')!;
    expect(promo.getAttribute('href')).toBe('/room/living-room');
    expect(promo.querySelector('img')!.getAttribute('alt')).toBe('');
    expect(promo.querySelector('img')!.getAttribute('loading')).toBe('lazy');
    expect(promo.textContent!.trim()).toBe('סלון');
    expect(panel('bedroom').querySelector('a.mega-promo')).toBeNull();
  });

  it("a click opens the room's panel; opening another room closes the first", async () => {
    const { fixture, button, panel } = await setup();
    button('living-room').click();
    fixture.detectChanges();
    expect(button('living-room').getAttribute('aria-expanded')).toBe('true');
    expect(panel('living-room').classList).toContain('open');
    button('bedroom').click();
    fixture.detectChanges();
    expect(button('living-room').getAttribute('aria-expanded')).toBe('false');
    expect(panel('living-room').classList).not.toContain('open');
    expect(button('bedroom').getAttribute('aria-expanded')).toBe('true');
    button('bedroom').click();
    fixture.detectChanges();
    expect(button('bedroom').getAttribute('aria-expanded')).toBe('false');
  });

  it("Escape inside a panel closes it and returns the focus to that room's button (F-03)", async () => {
    const { fixture, button, panel } = await setup();
    button('bedroom').click();
    fixture.detectChanges();
    const link = panel('bedroom').querySelector<HTMLElement>('a')!;
    link.focus();
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(button('bedroom').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button('bedroom'));
  });

  it("closes when the focus leaves the room's item", async () => {
    const { fixture, el, button } = await setup();
    button('living-room').click();
    fixture.detectChanges();
    const item = button('living-room').closest('.nav-item')!;
    item.dispatchEvent(new FocusEvent('focusout', { relatedTarget: button('bedroom'), bubbles: true }));
    fixture.detectChanges();
    expect(button('living-room').getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.mega.open')).toBeNull();
  });

  it('opens on hover after a short delay, cancelled when the pointer leaves first; leaving closes at once', async () => {
    const { fixture, button } = await setup(ROOMS, true);
    vi.useFakeTimers();
    const item = (slug: string) => button(slug).closest('.nav-item')!;
    item('living-room').dispatchEvent(new MouseEvent('mouseenter'));
    item('living-room').dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(300);
    fixture.detectChanges();
    expect(button('living-room').getAttribute('aria-expanded')).toBe('false');

    item('bedroom').dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(100);
    fixture.detectChanges();
    expect(button('bedroom').getAttribute('aria-expanded')).toBe('false');
    vi.advanceTimersByTime(100);
    fixture.detectChanges();
    expect(button('bedroom').getAttribute('aria-expanded')).toBe('true');
    // A mouse click on a hover device keeps the hovered panel open.
    button('bedroom').dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }));
    fixture.detectChanges();
    expect(button('bedroom').getAttribute('aria-expanded')).toBe('true');
    item('bedroom').dispatchEvent(new MouseEvent('mouseleave'));
    fixture.detectChanges();
    expect(button('bedroom').getAttribute('aria-expanded')).toBe('false');
  });

  it('starts the phone drawer with "מבצעים" and "חדש"', async () => {
    const { el } = await setup();
    const links = [...el.querySelectorAll<HTMLAnchorElement>('dialog.drawer .drawer-body a')].slice(0, 2);
    expect(links.map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['מבצעים', '/sale'],
      ['חדש', '/new'],
    ]);
    expect(el.querySelector('dialog.drawer')!.textContent).toContain('לפי סוג רהיט');
  });
});

// Audit F-01 (WCAG 2.4.11): the sticky header (up to ~142 px) covered elements focused with Shift+Tab. The header
// publishes its height for `scroll-padding-block-start` (src/styles/_components.scss), so focus scrolls clear of it.
describe('SiteHeader height for scroll padding', () => {
  it('sets --header-block-size on <html> from the header height and follows its changes', async () => {
    let notify: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    const fixture = TestBed.createComponent(SiteHeader);
    const header = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('header.header')!;
    let height = 142;
    header.getBoundingClientRect = () => ({ height }) as DOMRect;
    fixture.detectChanges();
    await fixture.whenStable();
    TestBed.inject(HttpTestingController)
      .match(() => true)
      .forEach((r) => r.flush(null, { status: 204, statusText: 'No Content' }));
    const value = () => document.documentElement.style.getPropertyValue('--header-block-size');
    expect(value()).toBe('142px');
    height = 64;
    notify();
    expect(value()).toBe('64px');
    fixture.destroy();
    expect(value()).toBe('');
    vi.unstubAllGlobals();
  });
});

// Audit A-05: the phone "תפריט" button opens a modal drawer but said neither that nor whether it is open.
describe('SiteHeader phone menu button', () => {
  it('says it opens a dialog and whether it is open', () => {
    const proto = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
    const native = { showModal: proto.showModal, close: proto.close };
    proto.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
    try {
      TestBed.configureTestingModule({
        providers: [
          { provide: PLATFORM_ID, useValue: 'server' },
          provideHttpClient(),
          provideHttpClientTesting(),
          provideRouter([]),
        ],
      });
      const fixture = TestBed.createComponent(SiteHeader);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const button = el.querySelector<HTMLButtonElement>('button.only-mobile[aria-label="תפריט"]')!;
      expect(button.getAttribute('aria-haspopup')).toBe('dialog');
      expect(button.getAttribute('aria-expanded')).toBe('false');
      button.click();
      fixture.detectChanges();
      expect(button.getAttribute('aria-expanded')).toBe('true');
      el.querySelector<HTMLDialogElement>('dialog.drawer')!.close();
      fixture.detectChanges();
      expect(button.getAttribute('aria-expanded')).toBe('false');
    } finally {
      proto.showModal = native.showModal;
      proto.close = native.close;
    }
  });
});
