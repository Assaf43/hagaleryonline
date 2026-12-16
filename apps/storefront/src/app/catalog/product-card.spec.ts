import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import type { ProductCard as Card } from '@hg/models';
import { ProductCard } from './product-card';

const swatch = (code: string, labelHe: string) => ({ code, labelHe, hex: '#888888' });

const card: Card = {
  id: 1,
  slug: 'alba',
  modelName: 'ALBA',
  nameHe: 'ספה',
  priceFrom: 100_000,
  struckFrom: null,
  savingsFrom: null,
  discountPercent: null,
  memberPriceFrom: null,
  memberPriceFromRegular: null,
  hasPriceRange: false,
  swatches: [swatch('beige', 'בז׳'), swatch('gray', 'אפור')],
  image: null,
  fulfillment: 'in_stock',
  leadTimeDays: 14,
  isNew: false,
  hoverImage: null,
  badges: [],
};

describe('ProductCard colour swatches (audit F-08, WCAG 1.1.1)', () => {
  function render(product: Card) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const f = TestBed.createComponent(ProductCard);
    f.componentRef.setInput('product', product);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('says the colours in text a screen reader reads, not in an aria-label on a paragraph', () => {
    const row = render(card).querySelector('.swatches')!;
    expect(row.hasAttribute('aria-label')).toBe(false);
    expect(row.querySelector('.visually-hidden')?.textContent?.trim()).toBe('צבעים: בז׳, אפור');
  });

  it('hides the colour dots themselves from the accessibility tree', () => {
    const dots = Array.from(render(card).querySelectorAll('.swatches .swatch'));
    expect(dots.length).toBe(2);
    expect(dots.every((d) => d.getAttribute('aria-hidden') === 'true')).toBe(true);
  });
});

describe('ProductCard photos and tags (design round D1b, decisions 115, 119)', () => {
  const photo = (url: string, altHe: string) => ({ url, altHe });
  function render(product: Card) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const f = TestBed.createComponent(ProductCard);
    f.componentRef.setInput('product', product);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }
  const withPhotos: Card = {
    ...card,
    image: photo('/p/clean.webp', 'ספה ALBA'),
    hoverImage: photo('/p/room.webp', 'ספה ALBA בסלון'),
  } as Card;

  it('keeps the alt text on the clean photo; the room photo is a lazy decorative duplicate (Review B5)', () => {
    const el = render(withPhotos);
    const imgs = [...el.querySelectorAll('.media img')] as HTMLImageElement[];
    expect(imgs.map((i) => [i.getAttribute('src'), i.getAttribute('alt')])).toEqual([
      ['/p/clean.webp', 'ספה ALBA'],
      ['/p/room.webp', ''],
    ]);
    expect(imgs[1]!.getAttribute('loading')).toBe('lazy');
    expect(imgs[1]!.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(imgs[0]!.classList.contains('cover')).toBe(true);
    expect(el.querySelector('hg-responsive-image.photo')!.classList.contains('fit-cover')).toBe(true);
  });

  it('has one photo when there is no room photo', () => {
    expect(render({ ...withPhotos, hoverImage: null }).querySelectorAll('.media img').length).toBe(1);
  });

  it('shows "X% הנחה", one merch tag, "חוסכים X ₪" and the delivery pill', () => {
    const el = render({
      ...withPhotos,
      priceFrom: 296_600,
      struckFrom: 349_000,
      savingsFrom: 52_400,
      discountPercent: 15,
      badges: ['bestseller', 'new'],
    });
    expect(el.querySelector('.tag-discount')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('15% הנחה');
    expect([...el.querySelectorAll('.tag-merch')].map((t) => t.textContent?.trim())).toEqual(['רב מכר']);
    expect(el.querySelector('.tag-savings')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('חוסכים 524 ₪');
    expect(el.querySelector('.tag-delivery')?.textContent?.trim()).toBe('אספקה עד 14 ימי עסקים');
  });

  it('a new product gets "חדש"; no tags without a sale or a badge', () => {
    expect(
      render({ ...withPhotos, badges: ['new'] })
        .querySelector('.tag-merch')
        ?.textContent?.trim(),
    ).toBe('חדש');
    TestBed.resetTestingModule();
    const plain = render(withPhotos);
    expect(plain.querySelector('.tag-merch, .tag-discount, .tag-savings')).toBeNull();
  });

  it('the on-photo button links to the product and names it', () => {
    const button = render(withPhotos).querySelector('a.photo-button')!;
    expect(button.getAttribute('href')).toBe('/product/alba');
    expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe('לבחירת אפשרויות: ALBA');
  });
});
