import { describe, expect, it } from 'vitest';
import { liveSaleRules, salePrice, type SaleRule, type SaleVariantInput } from './sale-price.js';

const rule = (o: Partial<SaleRule> & { id: number }): SaleRule => ({
  percent: 10,
  target: 'categories',
  targetIds: [1],
  startsAt: null,
  endsAt: null,
  ...o,
});
const variant = (o: Partial<SaleVariantInput> = {}): SaleVariantInput => ({
  productId: 7,
  categoryPathIds: [1, 2],
  price: 349000,
  compareAtPrice: null,
  ...o,
});

describe('salePrice', () => {
  it('no rule: regular price, nothing struck', () => {
    expect(salePrice(variant(), [])).toEqual({
      unitPrice: 349000,
      struck: null,
      savings: null,
      percent: null,
      salePromotionId: null,
    });
  });

  it('compareAtPrice alone strikes it', () => {
    expect(salePrice(variant({ price: 200000, compareAtPrice: 250000 }), [])).toEqual({
      unitPrice: 200000,
      struck: 250000,
      savings: 50000,
      percent: 20,
      salePromotionId: null,
    });
  });

  it('category rule rounds half up to whole shekels', () => {
    expect(salePrice(variant(), [rule({ id: 5, percent: 15 })])).toEqual({
      unitPrice: 296600,
      struck: 349000,
      savings: 52400,
      percent: 15,
      salePromotionId: 5,
    });
  });

  it('highest percent wins; equal percent -> lower id', () => {
    const rules = [rule({ id: 1, percent: 20 }), rule({ id: 2, percent: 30, target: 'products', targetIds: [7] })];
    expect(salePrice(variant(), rules).salePromotionId).toBe(2);
    expect(salePrice(variant(), rules).unitPrice).toBe(244300);
    const ties = [rule({ id: 9, percent: 20 }), rule({ id: 4, percent: 20, target: 'products', targetIds: [7] })];
    expect(salePrice(variant(), ties).salePromotionId).toBe(4);
  });

  it('compareAt above the regular price stays struck: 400000 vs sale 10% of 300000 -> 33%', () => {
    expect(salePrice(variant({ price: 300000, compareAtPrice: 400000 }), [rule({ id: 1 })])).toEqual({
      unitPrice: 270000,
      struck: 400000,
      savings: 130000,
      percent: 33,
      salePromotionId: 1,
    });
  });

  it('a parent category matches a child through categoryPathIds', () => {
    expect(salePrice(variant({ categoryPathIds: [1, 2, 3] }), [rule({ id: 1, targetIds: [2] })]).salePromotionId).toBe(
      1,
    );
    expect(salePrice(variant({ categoryPathIds: [3] }), [rule({ id: 1, targetIds: [2] })]).salePromotionId).toBeNull();
  });

  it('a sale that rounds to 0 off is no sale: 1% of 10 ₪', () => {
    const r = rule({ id: 3, percent: 1 });
    expect(salePrice(variant({ price: 1000 }), [r])).toEqual({
      unitPrice: 1000,
      struck: null,
      savings: null,
      percent: null,
      salePromotionId: null,
    });
    // compareAtPrice still strikes, but the line is not at a sale price.
    expect(salePrice(variant({ price: 1000, compareAtPrice: 2000 }), [r])).toEqual({
      unitPrice: 1000,
      struck: 2000,
      savings: 1000,
      percent: 50,
      salePromotionId: null,
    });
  });

  it('never below 0: 90% of 0.60 ₪ rounds to 1 ₪ off and stops at 0', () => {
    expect(salePrice(variant({ price: 60 }), [rule({ id: 1, percent: 90 })])).toMatchObject({
      unitPrice: 0,
      salePromotionId: 1,
    });
  });

  it('a rule for another product does not match', () => {
    const r = rule({ id: 1, target: 'products', targetIds: [99] });
    expect(salePrice(variant(), [r]).unitPrice).toBe(349000);
  });
});

describe('liveSaleRules', () => {
  const now = new Date('2026-12-15T10:00:00.000Z');
  it('drops not started and ended, keeps one ending today (inclusive)', () => {
    const notStarted = rule({ id: 1, startsAt: new Date('2026-12-16T00:00:00.000Z') });
    const ended = rule({ id: 2, endsAt: new Date('2026-12-14T21:59:59.999Z') });
    const endsToday = rule({ id: 3, endsAt: new Date('2026-12-15T21:59:59.999Z') });
    const open = rule({ id: 4 });
    expect(liveSaleRules([notStarted, ended, endsToday, open], now).map((r) => r.id)).toEqual([3, 4]);
  });
});
