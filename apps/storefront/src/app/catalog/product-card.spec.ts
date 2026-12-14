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
  compareAtFrom: null,
  discountPercent: null,
  memberPriceFrom: null,
  memberPriceFromRegular: null,
  hasPriceRange: false,
  swatches: [swatch('beige', 'בז׳'), swatch('gray', 'אפור')],
  image: null,
  fulfillment: 'in_stock',
  leadTimeDays: 14,
  isNew: false,
} as Card;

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
