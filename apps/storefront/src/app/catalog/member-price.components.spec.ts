import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import type { ProductCard as Card, VariantDetail } from '@hg/models';
import { CustomerStore } from '../account/customer.store';
import { customerMe } from '../account/account.testing';
import { PriceBlock } from './price-block';
import { ProductCard } from './product-card';
import { JoinBox } from './member-join-box';

const card: Card = {
  id: 1,
  slug: 'alba',
  modelName: 'ALBA',
  nameHe: 'ספה',
  priceFrom: 100_000,
  compareAtFrom: null,
  struckFrom: null,
  savingsFrom: null,
  discountPercent: null,
  memberPriceFrom: 90_000,
  memberPriceFromRegular: 100_000,
  hasPriceRange: false,
  swatches: [],
  image: null,
  fulfillment: 'in_stock',
  leadTimeDays: 14,
  isNew: false,
};

/** A variant as the API sends it: `salePrice` is the regular price (compare-at struck) unless `sale` is given. */
function variantOf(
  price: number,
  compareAtPrice: number | null,
  memberPrice: number | null,
  sale?: { unitPrice: number; percent: number },
): VariantDetail {
  const struck = sale
    ? (compareAtPrice ?? price)
    : compareAtPrice !== null && compareAtPrice > price
      ? compareAtPrice
      : null;
  const unitPrice = sale?.unitPrice ?? price;
  return {
    price,
    compareAtPrice,
    memberPrice,
    salePrice: {
      unitPrice,
      struck,
      savings: struck === null ? null : struck - unitPrice,
      percent: struck === null ? null : (sale?.percent ?? Math.round(((struck - unitPrice) * 100) / struck)),
      salePromotionId: sale ? 7 : null,
    },
  } as VariantDetail;
}

function setup() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  return TestBed.inject(CustomerStore);
}

describe('member price on the product card', () => {
  function render(_store: CustomerStore, product: Card = card) {
    const f = TestBed.createComponent(ProductCard);
    f.componentRef.setInput('product', product);
    f.detectChanges();
    return { f, text: () => (f.nativeElement as HTMLElement).textContent ?? '' };
  }

  it('shows the regular price only before the browser knows the viewer (server render)', () => {
    const { text } = render(setup());
    expect(text()).toContain('1,000');
    expect(text()).not.toContain('חברי מועדון');
    expect(text()).not.toContain('900');
  });

  it('shows the guest line once the viewer is a guest', () => {
    const store = setup();
    store.restore(null);
    const { text } = render(store);
    expect(text()).toContain('חברי מועדון:');
    expect(text()).toContain('900');
    expect(text()).toContain('1,000');
  });

  it('puts the member price on the main line for a member, the regular price struck, and a label', () => {
    const store = setup();
    store.restore(customerMe());
    const { f, text } = render(store);
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.price')?.textContent).toContain('900');
    expect(el.querySelector('s')?.textContent).toContain('במקום');
    expect(el.querySelector('s')?.textContent).toContain('1,000');
    expect(text()).toContain('מחיר מועדון');
    expect(text()).not.toContain('חברי מועדון:');
    expect(el.querySelector('.price')?.classList.contains('sale')).toBe(false);
  });

  it('a guest keeps the red sale price when the product also has a member price (decision 63)', () => {
    const onSale: Card = {
      ...card,
      priceFrom: 80_000,
      compareAtFrom: 100_000,
      struckFrom: 100_000,
      savingsFrom: 20_000,
      discountPercent: 20,
      memberPriceFrom: 70_000,
      memberPriceFromRegular: 80_000,
    };
    const store = setup();
    store.restore(null);
    const { f } = render(store, onSale);
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.price')?.classList.contains('sale')).toBe(true);
    expect(el.querySelector('s')?.textContent).toContain('במקום');
    expect(el.querySelector('s')?.textContent).not.toContain('מחיר רגיל');
  });

  it('a member strikes the regular price of the variant that gives the member price', () => {
    // A 450 without a member price, B 520 with member 400.
    const mixed: Card = {
      ...card,
      priceFrom: 45_000,
      memberPriceFrom: 40_000,
      memberPriceFromRegular: 52_000,
      hasPriceRange: true,
    };
    const store = setup();
    store.restore(customerMe());
    const el = render(store, mixed).f.nativeElement as HTMLElement;
    expect(el.querySelector('.price')?.textContent).toContain('400');
    expect(el.querySelector('s')?.textContent).toContain('520');
    expect(el.textContent).not.toContain('450');
  });

  it('a sale card: sale price in red, the regular price struck with "במקום", "חוסכים" and the percent tag', () => {
    const sale: Card = {
      ...card,
      priceFrom: 350_000,
      struckFrom: 500_000,
      compareAtFrom: 500_000,
      savingsFrom: 150_000,
      discountPercent: 30,
      memberPriceFrom: null,
      memberPriceFromRegular: null,
    };
    // Server render (viewer unknown) and a guest see the same guest prices.
    for (const viewer of ['unknown', 'guest'] as const) {
      TestBed.resetTestingModule();
      const store = setup();
      if (viewer === 'guest') store.restore(null);
      const el = render(store, sale).f.nativeElement as HTMLElement;
      const main = el.querySelector('.price')!;
      expect(main.classList.contains('sale')).toBe(true);
      expect(main.querySelector('.num')?.textContent).toContain('3,500');
      const old = el.querySelector('s.old-price')!;
      expect(old.classList.contains('num')).toBe(true);
      expect(old.querySelector('.visually-hidden')?.textContent).toBe('במקום ');
      expect(old.textContent).toContain('5,000');
      const savings = el.querySelector('.savings')!;
      expect(savings.textContent?.replace(/\s+/g, ' ').trim()).toBe('חוסכים 1,500 ₪');
      expect(savings.querySelector('bdi.num')?.textContent).toBe('1,500 ₪');
      expect(el.querySelector('.corner')?.textContent).toContain('-30%');
    }
  });

  it('a member whose member price beats the sale price: member price main, the sale price struck (decision 123)', () => {
    const sale: Card = {
      ...card,
      priceFrom: 350_000,
      struckFrom: 500_000,
      compareAtFrom: 500_000,
      savingsFrom: 150_000,
      discountPercent: 30,
      memberPriceFrom: 300_000,
      memberPriceFromRegular: 350_000,
    };
    const store = setup();
    store.restore(customerMe());
    const el = render(store, sale).f.nativeElement as HTMLElement;
    expect(el.querySelector('.price .num')?.textContent).toContain('3,000');
    expect(el.querySelector('.price')?.classList.contains('sale')).toBe(false);
    expect(el.querySelector('s')?.textContent).toContain('3,500');
    // The struck price is the sale price, never called "regular".
    expect(el.querySelector('s .visually-hidden')?.textContent).toBe('במקום ');
    expect(el.textContent).not.toContain('5,000');
    // The "-30%" tag is measured regular → sale, so it would contradict the struck sale price.
    expect(el.querySelector('.corner')?.textContent).not.toContain('%');
  });

  it('no savings line without a struck price', () => {
    const el = render(setup()).f.nativeElement as HTMLElement;
    expect(el.querySelector('.savings')).toBeNull();
  });

  it('a guest line says "החל מ-" when the card shows a price range', () => {
    const store = setup();
    store.restore(null);
    const el = render(store, { ...card, hasPriceRange: true }).f.nativeElement as HTMLElement;
    expect(el.querySelector('.member-line')?.textContent?.replace(/\s+/g, ' ')).toContain('חברי מועדון: החל מ-');
  });
});

describe('member price on the product page', () => {
  const variant = variantOf(100_000, null, 90_000);

  function render(v: VariantDetail = variant) {
    const f = TestBed.createComponent(PriceBlock);
    f.componentRef.setInput('variant', v);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('regular only until known; member price main for a member', () => {
    const store = setup();
    expect(render().textContent).not.toContain('900');
    store.restore(customerMe());
    const el = render();
    expect(el.querySelector('.price-now')?.textContent).toContain('900');
    expect(el.querySelector('s')?.textContent).toContain('1,000');
    expect(el.querySelector('s .visually-hidden')?.textContent).toBe('במקום ');
    expect(el.textContent).toContain('מחיר מועדון');
  });

  it('a guest keeps the red sale price when the variant also has a member price (decision 63)', () => {
    const store = setup();
    store.restore(null);
    const el = render(variantOf(80_000, 100_000, 70_000));
    expect(el.querySelector('.price-now')?.classList.contains('sale')).toBe(true);
    expect(el.querySelector('.price-now')?.textContent).toContain('800');
    expect(el.querySelector('s')?.textContent).toContain('במקום');
  });

  it('a sale: sale price in red, the regular price struck with "במקום", "חוסכים" and the percent badge', () => {
    for (const viewer of ['unknown', 'guest'] as const) {
      TestBed.resetTestingModule();
      const store = setup();
      if (viewer === 'guest') store.restore(null);
      const el = render(variantOf(500_000, null, null, { unitPrice: 350_000, percent: 30 }));
      const now = el.querySelector('.price-now')!;
      expect(now.classList.contains('sale')).toBe(true);
      expect(now.textContent).toContain('3,500');
      const old = el.querySelector('s.old')!;
      expect(old.classList.contains('num')).toBe(true);
      expect(old.querySelector('.visually-hidden')?.textContent).toBe('במקום ');
      expect(old.textContent).toContain('5,000');
      const savings = el.querySelector('.savings')!;
      expect(savings.textContent?.replace(/\s+/g, ' ').trim()).toBe('חוסכים 1,500 ₪');
      expect(savings.querySelector('bdi.num')?.textContent).toBe('1,500 ₪');
      expect(el.querySelector('.badge-sale')?.textContent).toContain('-30%');
    }
  });

  it('a member price above the sale price: a member sees the sale price, no member label (decision 123)', () => {
    const store = setup();
    store.restore(customerMe());
    const el = render(variantOf(500_000, null, 400_000, { unitPrice: 350_000, percent: 30 }));
    expect(el.querySelector('.price-now')?.textContent).toContain('3,500');
    expect(el.querySelector('.price-now')?.classList.contains('sale')).toBe(true);
    expect(el.textContent).not.toContain('מחיר מועדון');
    expect(el.textContent).not.toContain('4,000');
  });

  it('a member price below the sale price: the member pays it, the sale price struck', () => {
    const store = setup();
    store.restore(customerMe());
    const el = render(variantOf(500_000, null, 300_000, { unitPrice: 350_000, percent: 30 }));
    expect(el.querySelector('.price-now')?.textContent).toContain('3,000');
    expect(el.querySelector('s')?.textContent).toContain('3,500');
    expect(el.querySelector('s .visually-hidden')?.textContent).toBe('במקום ');
    expect(el.textContent).toContain('מחיר מועדון');
    // The "-30%" badge is measured regular → sale and would contradict the struck sale price.
    expect(el.querySelector('.badge-sale')).toBeNull();
  });

  it('no join box when the member price is not below the sale price', () => {
    const store = setup();
    store.restore(null);
    const f = TestBed.createComponent(JoinBox);
    f.componentRef.setInput('variant', variantOf(500_000, null, 400_000, { unitPrice: 350_000, percent: 30 }));
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('a')).toBeNull();
    f.componentRef.setInput('variant', variantOf(500_000, null, 300_000, { unitPrice: 350_000, percent: 30 }));
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('3,000');
  });

  it('a guest gets a box with a join link carrying the product url', () => {
    const store = setup();
    store.restore(null);
    const f = TestBed.createComponent(JoinBox);
    f.componentRef.setInput('variant', variant);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('חברי מועדון משלמים');
    expect(el.textContent).toContain('900');
    const a = el.querySelector('a')!;
    expect(a.textContent).toContain('התחברות או הצטרפות');
    expect(a.getAttribute('href')).toMatch(/^\/account\?next=/);
  });

  it('no box for a member or while unknown', () => {
    const store = setup();
    const f = TestBed.createComponent(JoinBox);
    f.componentRef.setInput('variant', variant);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('a')).toBeNull();
    store.restore(customerMe());
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('a')).toBeNull();
  });
});

// A-03: a price change after the page loaded (another size or colour) is spoken in a polite live region.
describe('price block live region', () => {
  it('stays silent on the first price and speaks a new one', async () => {
    setup().restore(null);
    const f = TestBed.createComponent(PriceBlock);
    f.componentRef.setInput('variant', variantOf(459_000, null, null));
    f.detectChanges();
    await f.whenStable();
    const live = () => (f.nativeElement as HTMLElement).querySelector('[aria-live="polite"]')!;
    expect(live().textContent?.trim()).toBe('');
    f.componentRef.setInput('variant', variantOf(499_000, null, null));
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(live().textContent?.trim()).toBe('מחיר: 4,990 ₪');
  });
});
