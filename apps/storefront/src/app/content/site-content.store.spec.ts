import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { SiteContentView } from '@hg/models';
import { SiteContentStore } from './site-content.store';

const site = (version = 1): SiteContentView => ({
  supportPhone: '03-1',
  supportEmail: 'a@b.test',
  whatsapp: '9725',
  shippingHtml: '<p>x</p>',
  accessibilityCoordinator: null,
  announcement: { id: 4, version, textHe: 'מבצע', linkUrl: null, linkLabelHe: null },
  announcements: [
    { id: 4, version, textHe: 'מבצע', linkUrl: null, linkLabelHe: null },
    { id: 5, version: 1, textHe: 'משלוח', linkUrl: null, linkLabelHe: null },
  ],
  footerPages: [{ slug: 'terms', labelHe: 'תקנון' }],
});

describe('SiteContentStore', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  });

  it('loads the site once', async () => {
    const store = TestBed.inject(SiteContentStore);
    const http = TestBed.inject(HttpTestingController);
    const first = store.load();
    const second = store.load();
    http.expectOne('/api/content/site').flush(site());
    await Promise.all([first, second]);
    expect(store.contact().phone).toBe('03-1');
    expect(store.footerPages()).toHaveLength(1);
    expect(store.announcements().map((a) => a.textHe)).toEqual(['מבצע', 'משלוח']);
    http.verify();
  });
});
