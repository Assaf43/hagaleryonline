import type { VariantDetail } from '@hg/models';
import { memberPriceView, variantPriceView } from './member-price';

describe('memberPriceView', () => {
  it('shows the regular price only while the viewer is unknown (server render)', () => {
    expect(memberPriceView(100_000, null, 90_000, null)).toEqual({
      main: 100_000,
      struck: null,
      savings: null,
      memberLine: null,
      joinLink: false,
    });
  });

  it('gives a guest the regular price and a member hint line with a join link', () => {
    expect(memberPriceView(100_000, null, 90_000, false)).toEqual({
      main: 100_000,
      struck: null,
      savings: null,
      memberLine: { kind: 'guest', price: 90_000 },
      joinLink: true,
    });
  });

  it('keeps the sale as it is for a guest', () => {
    const v = memberPriceView(80_000, 100_000, 70_000, false);
    expect(v).toMatchObject({ main: 80_000, struck: 100_000, memberLine: { kind: 'guest', price: 70_000 } });
  });

  it('makes the member price the main price for a member and strikes the regular price', () => {
    expect(memberPriceView(100_000, null, 90_000, true)).toEqual({
      main: 90_000,
      struck: 100_000,
      savings: 10_000,
      memberLine: { kind: 'member' },
      joinLink: false,
    });
  });

  it('member on sale: main = member price, struck = the current (sale) price', () => {
    expect(memberPriceView(80_000, 100_000, 70_000, true)).toMatchObject({ main: 70_000, struck: 80_000 });
  });

  it('no member price (or not lower): nothing changes for anybody', () => {
    for (const viewer of [null, false, true]) {
      expect(memberPriceView(100_000, 120_000, null, viewer)).toEqual({
        main: 100_000,
        struck: 120_000,
        savings: 20_000,
        memberLine: null,
        joinLink: false,
      });
    }
    expect(memberPriceView(100_000, null, 100_000, true).memberLine).toBeNull();
  });

  it('a member strikes the given regular price (the variant that gives the member price), only when it is higher', () => {
    // Card: A 450 without a member price, B 520 with member 400 → "החל מ-400" with 520 struck, never 450.
    expect(memberPriceView(450_000, null, 400_000, true, 520_000)).toMatchObject({ main: 400_000, struck: 520_000 });
    expect(memberPriceView(450_000, null, 400_000, true, 400_000)).toMatchObject({ main: 400_000, struck: null });
    expect(memberPriceView(450_000, null, 400_000, false, 520_000)).toMatchObject({ main: 450_000, struck: null });
  });

  it('savings = struck − main, for the guest and the member view', () => {
    expect(memberPriceView(80_000, 100_000, null, false).savings).toBe(20_000);
    expect(memberPriceView(80_000, 100_000, 70_000, true).savings).toBe(10_000);
    expect(memberPriceView(80_000, null, null, true).savings).toBeNull();
  });
});

describe('variantPriceView (decisions 118, 119, 123)', () => {
  /** A 5,000 sofa at 30% off: 3,500, 5,000 struck. */
  const onSale = (memberPrice: number | null): VariantDetail =>
    ({
      price: 500_000,
      compareAtPrice: null,
      memberPrice,
      salePrice: { unitPrice: 350_000, struck: 500_000, savings: 150_000, percent: 30, salePromotionId: 7 },
    }) as VariantDetail;

  it('shows the sale price with the regular price struck to a guest and in the server render', () => {
    for (const viewer of [null, false]) {
      expect(variantPriceView(onSale(null), viewer)).toEqual({
        main: 350_000,
        struck: 500_000,
        savings: 150_000,
        memberLine: null,
        joinLink: false,
      });
    }
  });

  it('a member price above the sale price is ignored: the member sees the sale price, no member line', () => {
    for (const viewer of [null, false, true])
      expect(variantPriceView(onSale(400_000), viewer)).toEqual({
        main: 350_000,
        struck: 500_000,
        savings: 150_000,
        memberLine: null,
        joinLink: false,
      });
    // Equal is not lower either.
    expect(variantPriceView(onSale(350_000), true).memberLine).toBeNull();
  });

  it('a member price below the sale price: the member pays it with the sale price struck, a guest gets the line', () => {
    expect(variantPriceView(onSale(300_000), true)).toEqual({
      main: 300_000,
      struck: 350_000,
      savings: 50_000,
      memberLine: { kind: 'member' },
      joinLink: false,
    });
    expect(variantPriceView(onSale(300_000), false)).toMatchObject({
      main: 350_000,
      struck: 500_000,
      memberLine: { kind: 'guest', price: 300_000 },
      joinLink: true,
    });
    // Server render / first paint: guest prices only.
    expect(variantPriceView(onSale(300_000), null)).toMatchObject({ main: 350_000, memberLine: null });
  });

  it('without a sale it is the regular price, with a higher compare-at price struck', () => {
    const plain = {
      price: 100_000,
      compareAtPrice: 120_000,
      memberPrice: null,
      salePrice: { unitPrice: 100_000, struck: 120_000, savings: 20_000, percent: 17, salePromotionId: null },
    } as VariantDetail;
    expect(variantPriceView(plain, false)).toMatchObject({ main: 100_000, struck: 120_000, savings: 20_000 });
  });
});
