import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import type { BannerView, HomeSectionView, HomeView, ImageRef, ProductCard } from '@hg/models';
import { PageMeta } from '../core/page-meta';
import { HomePage } from './home.page';

const img = (name: string): ImageRef => ({
  url: `/media/${name}.webp`,
  srcset: `/media/${name}-480.webp 480w`,
  avifSrcset: `/media/${name}-480.avif 480w`,
  width: 1200,
  height: 800,
  altHe: `alt ${name}`,
});

const banner = (over: Partial<BannerView> = {}): BannerView => ({
  id: 1,
  headlineHe: 'מבצע קיץ',
  sublineHe: 'עד 30 אחוז',
  ctaLabelHe: 'לקולקציה',
  linkUrl: '/category/sofas',
  image: img('desk'),
  mobileImage: img('mob'),
  video: null,
  altHe: 'באנר קיץ',
  overlay: 'none',
  ...over,
});

const card = (slug: string) =>
  ({
    slug,
    modelName: slug.toUpperCase(),
    nameHe: slug,
    image: img(slug),
    swatches: [],
    priceFrom: 100000,
    discountPercent: null,
    memberPriceFrom: null,
    memberPriceFromRegular: null,
    hasPriceRange: false,
    fulfillment: 'in_stock',
    leadTimeDays: 0,
    isNew: false,
    hoverImage: null,
    badges: [],
  }) as unknown as ProductCard;

const hero = (b: BannerView | null | BannerView[]): HomeSectionView => ({
  id: 1,
  kind: 'hero',
  titleHe: null,
  banners: Array.isArray(b) ? b : b ? [b] : [],
  fallback: {
    image: img('best'),
    category: { slug: 'sofas', nameHe: 'ספות' },
    room: { slug: 'living-room', nameHe: 'סלון' },
  },
});

async function render(sections: HomeSectionView[]) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  const fixture = TestBed.createComponent(HomePage);
  fixture.detectChanges();
  const http = TestBed.inject(HttpTestingController);
  http.expectOne('/api/content/home').flush({ sections } satisfies HomeView);
  await fixture.whenStable();
  fixture.detectChanges();
  http.verify();
  return fixture.nativeElement as HTMLElement;
}

describe('HomePage', () => {
  it('renders the default sections like today: static hero, trust, rooms, product rows, one API call', async () => {
    const el = await render([
      hero(null),
      { id: 2, kind: 'trust', titleHe: null },
      {
        id: 3,
        kind: 'rooms',
        titleHe: null,
        rooms: [
          {
            slug: 'living-room',
            nameHe: 'סלון',
            categories: [
              { slug: 'sofas', nameHe: 'ספות', image: img('sofas') },
              { slug: 'rugs', nameHe: 'שטיחים', image: null },
            ],
          },
        ],
      },
      { id: 4, kind: 'products', titleHe: 'הנמכרים ביותר', items: [card('a'), card('b')], link: null, layout: 'grid' },
      { id: 5, kind: 'products', titleHe: 'חדש באתר', items: [card('c')], link: null, layout: 'grid' },
    ]);
    expect(el.querySelector('h1')?.textContent).toContain('בית שמרגיש');
    const ctas = [...el.querySelectorAll('.ctas a')].map((a) => a.textContent?.trim());
    expect(ctas).toEqual(['לכל הספות', 'קנייה לפי חדר']);
    const heroImg = el.querySelector('.hero-art img');
    expect(heroImg?.getAttribute('loading')).toBe('eager');
    expect(heroImg?.getAttribute('fetchpriority')).toBe('high');
    expect(el.querySelector('.hero-art source')?.getAttribute('sizes')).toBe('(width >= 1024px) 55vw, 100vw');
    expect(el.querySelectorAll('.trust li')).toHaveLength(3);
    expect(el.querySelector('#room-living-room')?.textContent).toBe('סלון');
    expect(el.querySelectorAll('.types li')).toHaveLength(2);
    expect(el.querySelector('.types source')?.getAttribute('sizes')).toBe('(width >= 1024px) 16vw, 42vw');
    const heads = [...el.querySelectorAll('h2')].map((h) => h.textContent);
    expect(heads).toEqual(['סלון', 'הנמכרים ביותר', 'חדש באתר']);
    expect(el.querySelectorAll('hg-product-card')).toHaveLength(3);
  });

  it('shows a live banner as the hero with a mobile source, alt text and priority, the whole banner one link', async () => {
    const el = await render([hero(banner())]);
    expect(el.querySelector('h1')?.textContent).toBe('מבצע קיץ');
    expect(el.querySelector('.lead-text')?.textContent).toBe('עד 30 אחוז');
    // A stored button label is no longer shown (D3 follow-up): the banner is one cover link.
    expect(el.querySelector('.ctas')).toBeNull();
    expect(el.textContent).not.toContain('לקולקציה');
    const links = el.querySelectorAll('.hero a');
    expect(links).toHaveLength(1);
    expect(links[0].classList.contains('cover-link')).toBe(true);
    expect(links[0].getAttribute('href')).toBe('/category/sofas');
    expect(links[0].textContent).toBe('מבצע קיץ');
    const mobile = el.querySelector('picture source[media="(width < 768px)"]');
    expect(mobile?.getAttribute('srcset')).toContain('mob');
    expect(el.querySelector('.banner-art')?.classList.contains('has-mobile')).toBe(true);
    const image = el.querySelector('picture img');
    expect(image?.getAttribute('alt')).toBe('באנר קיץ');
    expect(image?.getAttribute('loading')).toBe('eager');
  });

  it('plays a banner video muted in a loop over the photo, with a pause button outside the link', async () => {
    const el = await render([hero(banner({ overlay: 'light', video: { id: 3, url: '/media/content/videos/v.mp4' } }))]);
    const video = el.querySelector('.hero-photo video') as HTMLVideoElement | null;
    expect(video?.getAttribute('src')).toBe('/media/content/videos/v.mp4');
    expect(video?.muted).toBe(true);
    expect(video?.hasAttribute('loop')).toBe(true);
    expect(video?.getAttribute('aria-hidden')).toBe('true');
    // A video banner keeps 16:9 on every screen (the has-video class), never the tall phone frame.
    expect(el.querySelector('.hero-photo')?.classList.contains('has-video')).toBe(true);
    // The photo stays underneath as the poster (and for reduced motion).
    expect(el.querySelector('.hero-photo picture img')).not.toBeNull();
    const toggle = el.querySelector('.hero-photo button.toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-label')).toBe('עצירת הסרטון');
    expect(toggle.closest('a')).toBeNull();
    toggle.click();
    TestBed.tick();
    expect(toggle.getAttribute('aria-label')).toBe('הפעלת הסרטון');
  });

  it('shows only the first hero section', async () => {
    const el = await render([hero(banner()), { ...hero(banner({ headlineHe: 'שני' })), id: 9 }]);
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toBe('מבצע קיץ');
  });

  it('opens an external banner link in the same tab with rel noopener, and omits a missing mobile source', async () => {
    const el = await render([hero(banner({ linkUrl: 'https://example.com/x', mobileImage: null }))]);
    const cta = el.querySelector('.hero a.cover-link');
    expect(cta?.getAttribute('href')).toBe('https://example.com/x');
    expect(cta?.getAttribute('rel')).toBe('noopener');
    expect(cta?.getAttribute('target')).toBeNull();
    expect(el.querySelector('picture source[media]')).toBeNull();
    expect(el.querySelector('.banner-art')?.classList.contains('has-mobile')).toBe(false);
  });

  it('renders category tiles, a product row with its link, and a banner pair (one banner: full width)', async () => {
    const el = await render([
      {
        id: 6,
        kind: 'categories',
        titleHe: 'סוגי רהיטים',
        categories: [
          { slug: 'sofas', nameHe: 'ספות', image: img('s') },
          { slug: 'tables', nameHe: 'שולחנות', image: null },
        ],
      },
      { id: 7, kind: 'products', titleHe: 'ספות', items: [card('a')], link: '/category/sofas', layout: 'grid' },
      { id: 8, kind: 'banner_pair', titleHe: null, banners: [banner({ id: 2 })] },
    ]);
    expect(el.querySelector('#sec-6')?.textContent).toBe('סוגי רהיטים');
    expect([...el.querySelectorAll('.types a')].map((a) => a.getAttribute('href'))).toEqual([
      '/category/sofas',
      '/category/tables',
    ]);
    const all = [...el.querySelectorAll('.section-head a')].find((a) => a.textContent === 'לכל המוצרים');
    expect(all?.getAttribute('href')).toBe('/category/sofas');
    expect(el.querySelector('.pair.single')).toBeTruthy();
    expect(el.querySelector('.pair li.card a.cover-link')?.getAttribute('href')).toBe('/category/sofas');
    expect(el.querySelector('.pair .btn')).toBeNull();
    expect(el.querySelector('.pair .headline')?.textContent).toBe('מבצע קיץ');
  });

  it('rotates several banners as a carousel: hidden h1, h2 slides, pause, arrows and dots (decision 120)', async () => {
    const el = await render([
      hero([banner({ id: 1, headlineHe: 'ראשון' }), banner({ id: 2, headlineHe: 'שני', overlay: 'light' })]),
    ]);
    expect(el.querySelector('h1')?.classList.contains('visually-hidden')).toBe(true);
    const region = el.querySelector('.carousel');
    expect(region?.getAttribute('aria-roledescription')).toBe('קרוסלה');
    const slides = [...el.querySelectorAll('.slide')];
    expect(slides.map((s) => s.getAttribute('aria-label'))).toEqual(['באנר 1 מתוך 2', 'באנר 2 מתוך 2']);
    expect(slides[0].querySelector('h2')?.textContent).toBe('ראשון');
    expect(slides[1].hasAttribute('inert')).toBe(true);
    expect(slides[1].querySelector('.on-photo.text-light .overlay-headline')?.textContent).toBe('שני');
    // Only the first slide's photo is a priority load.
    expect(slides[1].querySelector('img')?.getAttribute('loading')).toBe('lazy');
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('.controls button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'עצירת ההחלפה האוטומטית',
      'הבאנר הקודם',
      'באנר 1 מתוך 2',
      'באנר 2 מתוך 2',
      'הבאנר הבא',
    ]);
    expect(buttons[2].getAttribute('aria-current')).toBe('true');
    buttons[4].click();
    TestBed.tick();
    expect(el.querySelectorAll('.slide')[1].classList.contains('current')).toBe(true);
    expect(el.querySelectorAll('.slide')[0].hasAttribute('inert')).toBe(true);
    buttons[1].click();
    buttons[1].click();
    TestBed.tick();
    expect(el.querySelectorAll('.slide')[1].classList.contains('current')).toBe(true);
  });

  it('shows one banner with its text on the photo and the whole photo as the link without a button', async () => {
    const el = await render([hero(banner({ overlay: 'dark', ctaLabelHe: null }))]);
    expect(el.querySelector('.carousel')).toBeNull();
    expect(el.querySelector('.hero-photo.text-dark h1')?.textContent).toBe('מבצע קיץ');
    const links = el.querySelectorAll('.hero-photo a');
    expect(links).toHaveLength(1);
    expect(links[0].classList.contains('cover-link')).toBe(true);
    expect(links[0].textContent).toBe('מבצע קיץ');
  });

  it('renders the category strip, room cards, a product row and the newsletter band (D3)', async () => {
    const el = await render([
      {
        id: 20,
        kind: 'category_strip',
        titleHe: null,
        tiles: [
          { kind: 'sale', link: '/sale', nameHe: 'מבצעים', image: img('sale') },
          { kind: 'new', link: '/new', nameHe: 'חדש באתר', image: null },
          { kind: 'category', link: '/category/sofas', nameHe: 'ספות', image: img('sofas') },
        ],
      },
      {
        id: 21,
        kind: 'room_cards',
        titleHe: 'קנייה לפי חדר',
        rooms: [{ slug: 'bedroom', nameHe: 'חדר שינה', image: img('bed') }],
      },
      { id: 22, kind: 'products', titleHe: 'במבצע עכשיו', items: [card('a')], link: '/sale', layout: 'row' },
      { id: 23, kind: 'newsletter', titleHe: null },
    ]);
    expect(el.querySelector('h1')?.classList.contains('visually-hidden')).toBe(true);
    const strip = el.querySelector('nav.strip');
    expect(strip?.getAttribute('aria-label')).toBe('סוגי רהיטים');
    expect([...el.querySelectorAll('.strip a')].map((a) => a.getAttribute('href'))).toEqual([
      '/sale',
      '/new',
      '/category/sofas',
    ]);
    expect(el.querySelector('.strip img')?.getAttribute('alt')).toBe('');
    expect(el.querySelector('#sec-21')?.textContent).toBe('קנייה לפי חדר');
    expect(el.querySelector('.cards a')?.getAttribute('href')).toBe('/room/bedroom');
    expect(el.querySelector('hg-product-row #sec-22')?.textContent).toBe('במבצע עכשיו');
    expect(el.querySelector('hg-product-row a.all')?.getAttribute('href')).toBe('/sale');
    expect(el.querySelector('.band hg-newsletter-form h2')?.textContent).toBe('הצטרפו לרשימת הדיוור');
  });

  it('answers 503 (serverError) and shows a retry when the home fails to load', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const serverError = vi.spyOn(TestBed.inject(PageMeta), 'serverError');
    const fixture = TestBed.createComponent(HomePage);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/content/home')
      .flush({}, { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(serverError).toHaveBeenCalled();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="alert"]')).toBeTruthy();
    expect(root.querySelector('h1')?.textContent).toBe('לא הצלחנו לטעון את הדף');
  });
});
