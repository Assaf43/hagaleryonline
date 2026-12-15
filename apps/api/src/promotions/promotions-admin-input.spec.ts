import { describe, expect, it } from 'vitest';
import { parsePromotionInput } from './promotions-admin-input.js';

const sale = (over: Record<string, unknown> = {}) => ({
  name: 'מבצע ספות',
  kind: 'sale_price',
  code: null,
  discountType: 'percent',
  value: 20,
  target: 'categories',
  targetIds: [3],
  minSubtotal: 0,
  startsAt: null,
  endsAt: null,
  usageLimit: null,
  active: true,
  ...over,
});

const fieldOf = (body: unknown): string | null => {
  try {
    parsePromotionInput(body);
    return null;
  } catch (e) {
    return (e as { getResponse?: () => { field?: string } }).getResponse?.().field ?? 'unknown';
  }
};

describe('parsePromotionInput: sale_price (decisions 118-119)', () => {
  it('accepts percent 1-90 on categories or products', () => {
    expect(parsePromotionInput(sale())).toMatchObject({ kind: 'sale_price', value: 20, appliesToSalePrices: true });
    expect(parsePromotionInput(sale({ value: 1 })).value).toBe(1);
    expect(parsePromotionInput(sale({ value: 90, target: 'products', targetIds: [5] })).value).toBe(90);
  });

  it('always stores appliesToSalePrices true on a sale_price, whatever was sent', () => {
    expect(parsePromotionInput(sale({ appliesToSalePrices: false })).appliesToSalePrices).toBe(true);
  });

  it.each([
    ['code', { code: 'ZZ' }],
    ['usageLimit', { usageLimit: 5 }],
    ['minSubtotal', { minSubtotal: 10_000 }],
    ['membersOnly', { membersOnly: true }],
    ['isWelcome', { isWelcome: true }],
    ['discountType', { discountType: 'fixed', value: 1_000 }],
    ['target', { target: 'order', targetIds: [] }],
    ['value', { value: 0 }],
    ['value', { value: 91 }],
  ])('refuses %s', (field, over) => {
    expect(fieldOf(sale(over))).toBe(field);
  });

  it('carries appliesToSalePrices on the other kinds: boolean or missing', () => {
    const coupon = {
      ...sale({ kind: 'coupon', code: 'ZZ1', usageLimit: 3, target: 'order', targetIds: [] }),
    };
    expect(parsePromotionInput(coupon).appliesToSalePrices).toBeUndefined();
    expect(parsePromotionInput({ ...coupon, appliesToSalePrices: false }).appliesToSalePrices).toBe(false);
    expect(fieldOf({ ...coupon, appliesToSalePrices: 'no' })).toBe('appliesToSalePrices');
  });
});
