import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { PageMeta } from '../core/page-meta';
import { InfoPage } from './info.page';

describe('InfoPage', () => {
  function open(slug: string) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const meta = TestBed.inject(PageMeta);
    const set = vi.spyOn(meta, 'set');
    const notFound = vi.spyOn(meta, 'notFound');
    const fixture = TestBed.createComponent(InfoPage);
    fixture.componentRef.setInput('slug', slug);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), set, notFound };
  }
  const settle = async (f: { detectChanges(): void; whenStable(): Promise<unknown> }) => {
    await f.whenStable();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
  };

  it('renders title, body and the update date, with the page noindex flag', async () => {
    const { fixture, http, set } = open('shipping');
    http.expectOne('/api/content/pages/shipping').flush({
      slug: 'shipping',
      titleHe: 'משלוחים',
      bodyHtml: '<p>טקסט</p>',
      metaDescriptionHe: null,
      noindex: true,
      updatedAt: '2026-11-05T10:00:00.000Z',
    });
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toBe('משלוחים');
    expect(el.querySelector('hg-rich-text p')?.textContent).toBe('טקסט');
    expect(el.querySelector('.updated bdi')?.textContent).toBe('05.11.2026');
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ path: '/info/shipping', noindex: true }));
  });

  it('answers 404 for an unknown page', async () => {
    const { fixture, http, notFound } = open('nope');
    http.expectOne('/api/content/pages/nope').flush({ code: 'not_found' }, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    expect(notFound).toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).querySelector('h1')?.textContent).toBe('הדף לא נמצא');
  });

  it('ignores a slow answer for the previous slug', async () => {
    const { fixture, http } = open('a');
    const first = http.expectOne('/api/content/pages/a');
    fixture.componentRef.setInput('slug', 'b');
    fixture.detectChanges();
    const second = http.expectOne('/api/content/pages/b');
    const page = (slug: string) => ({
      slug,
      titleHe: slug === 'a' ? 'ראשון' : 'שני',
      bodyHtml: '<p>x</p>',
      metaDescriptionHe: null,
      noindex: false,
      updatedAt: '2026-11-05T10:00:00.000Z',
    });
    second.flush(page('b'));
    first.flush(page('a'));
    await settle(fixture);
    expect((fixture.nativeElement as HTMLElement).querySelector('h1')?.textContent).toBe('שני');
  });

  describe('accessibility statement', () => {
    const page = {
      slug: 'accessibility',
      titleHe: 'הצהרת נגישות',
      bodyHtml: '<p>נוסח</p>',
      metaDescriptionHe: null,
      noindex: false,
      updatedAt: '2026-11-05T10:00:00.000Z',
    };
    const site = (accessibilityCoordinator: unknown) => ({
      supportPhone: '',
      supportEmail: '',
      whatsapp: '',
      shippingHtml: '',
      accessibilityCoordinator,
      announcement: null,
      announcements: [],
      footerPages: [],
    });

    it('shows the coordinator with a phone and an e-mail link after the text', async () => {
      const { fixture, http } = open('accessibility');
      http.expectOne('/api/content/pages/accessibility').flush(page);
      await new Promise((resolve) => setTimeout(resolve));
      http
        .expectOne('/api/content/site')
        .flush(site({ name: 'דנה כהן', phone: '03-1234567', email: 'a@example.test' }));
      await settle(fixture);
      const el = fixture.nativeElement as HTMLElement;
      const section = el.querySelector('section.coordinator') as HTMLElement;
      expect(section.getAttribute('aria-labelledby')).toBe('coordinator-title');
      expect(section.querySelector('#coordinator-title')?.textContent).toBe('רכז/ת הנגישות');
      expect(section.textContent).toContain('דנה כהן');
      const tel = section.querySelector<HTMLAnchorElement>('a[href^="tel:"]');
      expect(tel?.getAttribute('href')).toBe('tel:03-1234567');
      expect(tel?.querySelector('bdi')?.textContent).toBe('03-1234567');
      expect(section.querySelector('a[href="mailto:a@example.test"]')).not.toBeNull();
    });

    it('says the details will be published soon while there is no coordinator', async () => {
      const { fixture, http } = open('accessibility');
      http.expectOne('/api/content/pages/accessibility').flush(page);
      await new Promise((resolve) => setTimeout(resolve));
      http.expectOne('/api/content/site').flush(site(null));
      await settle(fixture);
      const section = (fixture.nativeElement as HTMLElement).querySelector('section.coordinator') as HTMLElement;
      expect(section.textContent).toContain('פרטי רכז/ת הנגישות יפורסמו בקרוב.');
      expect(section.querySelector('a')).toBeNull();
    });

    it('does not show the section on other pages', async () => {
      const { fixture, http } = open('terms');
      http.expectOne('/api/content/pages/terms').flush({ ...page, slug: 'terms', titleHe: 'תקנון' });
      await settle(fixture);
      http.expectNone('/api/content/site');
      expect((fixture.nativeElement as HTMLElement).querySelector('section.coordinator')).toBeNull();
    });
  });
});
