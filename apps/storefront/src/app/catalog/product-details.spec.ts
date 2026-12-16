import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import type { ProductDetail, VariantDetail } from '@hg/models';
import { ProductDetails, warrantyText } from './product-details';
import { SiteContentStore } from '../content/site-content.store';

const variant = (widthCm: number): VariantDetail =>
  ({
    sku: `S${widthCm}`,
    dimensions: {
      widthCm,
      depthCm: 100,
      heightCm: 80,
      weightKg: null,
      seatHeightCm: null,
      seatDepthCm: null,
      chaiseWidthCm: null,
      chaiseDepthCm: null,
    },
  }) as VariantDetail;

const product = (over: Partial<ProductDetail> = {}): ProductDetail =>
  ({
    descriptionHe: '<p>ספה נוחה</p>',
    specs: [],
    countryOfOrigin: null,
    warrantyMonths: null,
    careHe: null,
    requiresAssembly: false,
    ...over,
  }) as ProductDetail;

describe('ProductDetails', () => {
  let fixture: ComponentFixture<ProductDetails>;
  const el = () => fixture.nativeElement as HTMLElement;

  async function setup(p: ProductDetail, v: VariantDetail, shippingHtml = '') {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    TestBed.inject(SiteContentStore).site.set({
      supportPhone: '',
      supportEmail: '',
      whatsapp: '',
      shippingHtml,
      accessibilityCoordinator: null,
      announcement: null,
      announcements: [],
      footerPages: [],
    });
    fixture = TestBed.createComponent(ProductDetails);
    fixture.componentRef.setInput('product', p);
    fixture.componentRef.setInput('variant', v);
    fixture.detectChanges();
    await fixture.whenStable();
  }
  const sections = () => Array.from(el().querySelectorAll('details'));
  const rows = (section: number) =>
    Array.from(sections()[section].querySelectorAll('tr')).map((tr) => [
      tr.querySelector('th')?.textContent?.trim(),
      tr.querySelector('td')?.textContent?.trim(),
    ]);

  it('details renders four sections with the description open', async () => {
    await setup(product(), variant(280), '<p>משלוח</p>');
    const s = sections();
    expect(s.map((d) => d.querySelector('summary')?.textContent?.trim())).toEqual([
      'תיאור',
      'מידות',
      'מפרט',
      'משלוח, הרכבה והחזרות',
    ]);
    expect(s.map((d) => d.open)).toEqual([true, false, false, false]);
    expect(s[0].querySelector('p')?.textContent).toBe('ספה נוחה');
    expect(el().querySelectorAll('th[scope="row"]').length).toBeGreaterThan(0);
  });

  it('dimensions follow the variant', async () => {
    await setup(product(), variant(280));
    expect(rows(1)[0]).toEqual(['רוחב', '280 ס״מ']);
    fixture.componentRef.setInput('variant', variant(240));
    fixture.detectChanges();
    expect(rows(1)[0]).toEqual(['רוחב', '240 ס״מ']);
  });

  it('specs skip empty rows', async () => {
    await setup(
      product({
        specs: [
          { code: 'style', nameHe: 'סגנון', valuesHe: ['מודרני', 'קלאסי'] },
          { code: 'empty', nameHe: 'ריק', valuesHe: [] },
        ],
        warrantyMonths: 24,
      }),
      variant(280),
    );
    expect(rows(2)).toEqual([
      ['סגנון', 'מודרני, קלאסי'],
      ['אחריות', 'שנתיים'],
      ['הרכבה', 'מגיע מורכב'],
    ]);
    fixture.componentRef.setInput('product', product({ requiresAssembly: true, careHe: 'ניגוב עדין' }));
    fixture.detectChanges();
    expect(rows(2)).toEqual([
      ['הוראות תחזוקה', 'ניגוב עדין'],
      ['הרכבה', 'נדרשת הרכבה'],
    ]);
  });

  it('warranty reads naturally and is skipped when there is none', async () => {
    expect([0, 1, 2, 12, 24, 36].map(warrantyText)).toEqual([
      null,
      'חודש אחד',
      'חודשיים',
      'שנה',
      'שנתיים',
      '36 חודשים',
    ]);
    expect(warrantyText(null)).toBeNull();
    await setup(product({ warrantyMonths: 0 }), variant(280));
    expect(rows(2).map(([label]) => label)).not.toContain('אחריות');
    fixture.componentRef.setInput('product', product({ warrantyMonths: 12 }));
    fixture.detectChanges();
    expect(rows(2)).toContainEqual(['אחריות', 'שנה']);
  });

  it('shipping section shows the shipping HTML from the site details', async () => {
    await setup(product(), variant(280), '<p>משלוח חינם</p><p>עד הבית</p>');
    const ps = Array.from(sections()[3].querySelectorAll('p')).map((p) => p.textContent);
    expect(ps).toEqual(['משלוח חינם', 'עד הבית']);
  });
});

describe('ProductDetails without shipping text', () => {
  it('hides the shipping section when the site details are missing', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ProductDetails);
    fixture.componentRef.setInput('product', product());
    fixture.componentRef.setInput('variant', variant(280));
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('משלוח, הרכבה והחזרות');
  });
});

describe('ProductDetails sizing link', () => {
  it('links to /sizing-guide', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ProductDetails);
    fixture.componentRef.setInput('product', {
      descriptionHe: '',
      specs: [],
      countryOfOrigin: null,
      warrantyMonths: null,
      careHe: null,
      requiresAssembly: false,
    } as unknown as ProductDetail);
    fixture.componentRef.setInput('variant', variant(200));
    fixture.detectChanges();
    await fixture.whenStable();
    const a = (fixture.nativeElement as HTMLElement).querySelector('a[href="/sizing-guide"]');
    expect(a?.textContent?.trim()).toBe('איך למדוד?');
  });
});
