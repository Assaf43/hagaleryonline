import { normalizeCouponCode } from '@hg/models';
import {
  couponError,
  couponProblem,
  discountAmount,
  eligibleSubtotal,
  evaluateDiscount,
  eligibility,
  promotionEnded,
  type DiscountLine,
  type PromotionRule,
} from './discount-engine.js';

const NOW = new Date('2026-11-11T12:00:00Z');
const DAY = 24 * 60 * 60_000;

let nextId = 1;
function rule(patch: Partial<PromotionRule> = {}): PromotionRule {
  return {
    id: nextId++,
    name: 'מבצע',
    kind: 'automatic',
    code: null,
    discountType: 'percent',
    value: 10,
    target: 'order',
    targetIds: [],
    minSubtotal: 0,
    startsAt: null,
    endsAt: null,
    usageLimit: null,
    usedCount: 0,
    active: true,
    membersOnly: false,
    appliesToMemberPrices: false,
    appliesToSalePrices: true,
    ...patch,
  };
}
const coupon = (patch: Partial<PromotionRule> = {}) => rule({ kind: 'coupon', code: 'SAVE', name: 'קופון', ...patch });

/** Sofas (10) → corner sofas (11); tables (20). */
const line = (
  productId: number,
  categoryPathIds: number[],
  lineTotal: number,
  atMemberPrice = false,
  atSalePrice = false,
): DiscountLine => ({
  productId,
  categoryPathIds,
  lineTotal,
  atMemberPrice,
  atSalePrice,
});
const cornerSofa = line(1, [10, 11], 300_000);
const table = line(2, [20], 100_000);
const LINES = [cornerSofa, table];

describe('discount engine (spec §6, CRT-03, decision 70)', () => {
  describe('amounts', () => {
    it('percent on the whole order', () => {
      expect(discountAmount(rule({ value: 10 }), LINES)).toBe(40_000);
    });

    it('percent rounds half up to whole shekels, once per order (never per line)', () => {
      // 10% of 1,995 ₪ = 199.5 ₪ → 200 ₪; 10% of 1,994 ₪ = 199.4 ₪ → 199 ₪.
      expect(discountAmount(rule({ value: 10 }), [line(1, [10], 199_500)])).toBe(20_000);
      expect(discountAmount(rule({ value: 10 }), [line(1, [10], 199_400)])).toBe(19_900);
      // 15% of 10.03 ₪ = 1.5045 ₪ → 2 ₪; 12% of 10.01 ₪ = 1.2012 ₪ → 1 ₪.
      expect(discountAmount(rule({ value: 15 }), [line(1, [10], 1_003)])).toBe(200);
      expect(discountAmount(rule({ value: 12 }), [line(1, [10], 1_001)])).toBe(100);
      // Two lines of 15 ₪ at 10%: 30 ₪ → 3 ₪ (rounding per line would give 2 + 2 = 4 ₪).
      expect(discountAmount(rule({ value: 10 }), [line(1, [10], 1_500), line(2, [10], 1_500)])).toBe(300);
      // Always a multiple of 100 agorot.
      for (const base of [1, 99, 12_345, 987_654])
        expect(discountAmount(rule({ value: 7 }), [line(1, [10], base)]) % 100).toBe(0);
    });

    it('100% never exceeds the eligible subtotal; only that cap can leave agorot', () => {
      expect(discountAmount(rule({ value: 100 }), LINES)).toBe(400_000);
      // 100% of 10.50 ₪ rounds to 11 ₪, capped at 10.50 ₪.
      expect(discountAmount(rule({ value: 100 }), [line(1, [10], 1_050)])).toBe(1_050);
    });

    it('a fixed discount is capped at the eligible subtotal', () => {
      expect(discountAmount(rule({ discountType: 'fixed', value: 50_000 }), LINES)).toBe(50_000);
      expect(discountAmount(rule({ discountType: 'fixed', value: 900_000 }), LINES)).toBe(400_000);
      const onTables = rule({ discountType: 'fixed', value: 150_000, target: 'categories', targetIds: [20] });
      expect(discountAmount(onTables, LINES)).toBe(100_000);
    });

    it('a category target includes its sub-categories', () => {
      const sofas = rule({ target: 'categories', targetIds: [10] });
      expect(eligibleSubtotal(sofas, LINES)).toBe(300_000);
      expect(discountAmount(sofas, LINES)).toBe(30_000);
      const corner = rule({ target: 'categories', targetIds: [11] });
      expect(eligibleSubtotal(corner, LINES)).toBe(300_000);
      const other = rule({ target: 'categories', targetIds: [99] });
      expect(eligibleSubtotal(other, LINES)).toBe(0);
    });

    it('a product target counts only those products', () => {
      const tableOnly = rule({ target: 'products', targetIds: [2] });
      expect(eligibleSubtotal(tableOnly, LINES)).toBe(100_000);
      expect(discountAmount(tableOnly, LINES)).toBe(10_000);
    });
  });

  describe('eligibility', () => {
    it('the minimum is on the eligible subtotal, not the whole cart', () => {
      const tables = rule({ target: 'categories', targetIds: [20], minSubtotal: 150_000 });
      // The cart is 400,000 but the tables only 100,000.
      expect(evaluateDiscount(LINES, [tables], null, NOW).applied).toBeNull();
      const ok = rule({ target: 'categories', targetIds: [20], minSubtotal: 100_000 });
      expect(evaluateDiscount(LINES, [ok], null, NOW).applied?.amount).toBe(10_000);
    });

    it('dates: not before the start, not after the end', () => {
      const future = rule({ startsAt: new Date(NOW.getTime() + DAY) });
      const past = rule({ endsAt: new Date(NOW.getTime() - 1) });
      const running = rule({ startsAt: new Date(NOW.getTime() - DAY), endsAt: new Date(NOW.getTime() + DAY) });
      expect(evaluateDiscount(LINES, [future], null, NOW).applied).toBeNull();
      expect(evaluateDiscount(LINES, [past], null, NOW).applied).toBeNull();
      expect(evaluateDiscount(LINES, [running], null, NOW).applied?.amount).toBe(40_000);
      // The boundaries themselves are inside.
      expect(evaluateDiscount(LINES, [rule({ startsAt: NOW, endsAt: NOW })], null, NOW).applied?.amount).toBe(40_000);
    });

    it('an inactive promotion never applies', () => {
      expect(evaluateDiscount(LINES, [rule({ active: false })], null, NOW).applied).toBeNull();
    });

    it('a promotion whose amount rounds to 0 does not apply', () => {
      // 1% of 0.40 ₪ → 0 ₪.
      const tiny = [line(1, [10], 40)];
      expect(evaluateDiscount(tiny, [rule({ value: 1 })], null, NOW).applied).toBeNull();
      const result = evaluateDiscount(tiny, [], coupon({ value: 1 }), NOW);
      expect(result).toMatchObject({ applied: null, couponOutcome: 'invalid', couponProblem: 'not_applicable' });
      expect(couponError(coupon({ value: 1 }), 40, NOW)).toBe('הקופון לא חל על המוצרים בסל');
    });

    it('no lines → no discount', () => {
      expect(evaluateDiscount([], [rule()], null, NOW)).toEqual({
        applied: null,
        promotion: null,
        couponOutcome: 'none',
        couponProblem: null,
      });
    });
  });

  describe('one discount per order', () => {
    it('the largest automatic promotion wins', () => {
      const small = rule({ name: 'קטן', value: 5 });
      const big = rule({ name: 'גדול', discountType: 'fixed', value: 60_000 });
      const result = evaluateDiscount(LINES, [small, big], null, NOW);
      expect(result.applied).toEqual({ labelHe: 'גדול', amount: 60_000, source: 'automatic', code: null });
      expect(result.promotion?.id).toBe(big.id);
      expect(result.couponOutcome).toBe('none');
    });

    it('a better coupon beats the automatic promotion', () => {
      const auto = rule({ value: 5 });
      const code = coupon({ value: 20 });
      const result = evaluateDiscount(LINES, [auto], code, NOW);
      expect(result.applied).toEqual({ labelHe: 'קופון', amount: 80_000, source: 'coupon', code: 'SAVE' });
      expect(result.promotion?.id).toBe(code.id);
      expect(result.couponOutcome).toBe('applied');
      expect(result.couponProblem).toBeNull();
    });

    it('a tie goes to the automatic promotion', () => {
      const auto = rule({ value: 10 });
      const code = coupon({ discountType: 'fixed', value: 40_000 });
      const result = evaluateDiscount(LINES, [auto], code, NOW);
      expect(result.applied?.source).toBe('automatic');
      expect(result.couponOutcome).toBe('lost_to_automatic');
    });

    it('a coupon that loses → lost_to_automatic, the automatic one applies', () => {
      const auto = rule({ value: 25 });
      const result = evaluateDiscount(LINES, [auto], coupon({ value: 10 }), NOW);
      expect(result.applied).toMatchObject({ amount: 100_000, source: 'automatic' });
      expect(result.couponOutcome).toBe('lost_to_automatic');
      expect(result.couponProblem).toBe('lost');
    });

    it('a coupon whose usage limit is reached is invalid', () => {
      const used = coupon({ usageLimit: 3, usedCount: 3 });
      const result = evaluateDiscount(LINES, [], used, NOW);
      expect(result.applied).toBeNull();
      expect(result.couponOutcome).toBe('invalid');
      expect(result.couponProblem).toBe('exhausted');
      expect(evaluateDiscount(LINES, [], coupon({ usageLimit: 3, usedCount: 2 }), NOW).couponOutcome).toBe('applied');
    });

    it('an invalid coupon leaves the automatic promotion in place', () => {
      const auto = rule({ value: 5 });
      const result = evaluateDiscount(LINES, [auto], coupon({ active: false }), NOW);
      expect(result.applied?.source).toBe('automatic');
      expect(result.couponOutcome).toBe('invalid');
      expect(result.couponProblem).toBe('expired');
    });

    it('automatic promotions in the list that are coupons are ignored', () => {
      expect(evaluateDiscount(LINES, [coupon()], null, NOW).applied).toBeNull();
    });
  });

  describe('promotionEnded (retry of an order with a promotion)', () => {
    it('inactive, out of dates or used up', () => {
      expect(promotionEnded(coupon(), NOW)).toBe(false);
      expect(promotionEnded(coupon({ active: false }), NOW)).toBe(true);
      expect(promotionEnded(coupon({ endsAt: new Date(NOW.getTime() - 1) }), NOW)).toBe(true);
      expect(promotionEnded(coupon({ startsAt: new Date(NOW.getTime() + DAY) }), NOW)).toBe(true);
      expect(promotionEnded(coupon({ usageLimit: 2, usedCount: 2 }), NOW)).toBe(true);
      expect(promotionEnded(coupon({ usageLimit: 2, usedCount: 1 }), NOW)).toBe(false);
    });
  });

  describe('normalizeCouponCode (@hg/models)', () => {
    it('NFKC, bidi and zero-width marks removed, trimmed, upper-case', () => {
      expect(normalizeCouponCode(' \u200Fsave10\u200E ')).toBe('SAVE10');
      expect(normalizeCouponCode('\u202Bwin\u200Bter\u202C\uFEFF')).toBe('WINTER');
      expect(normalizeCouponCode('\u2066\uFF33\uFF21\uFF2C\uFF25\uFF12\uFF10\u2069')).toBe('SALE20');
    });
  });

  describe('coupon errors', () => {
    it('unknown, expired, inactive, not started, exhausted, below minimum, not applicable', () => {
      expect(couponError(null, 400_000, NOW)).toBe('קוד הקופון לא קיים');
      expect(couponError(rule(), 400_000, NOW)).toBe('קוד הקופון לא קיים');
      expect(couponError(coupon({ endsAt: new Date(NOW.getTime() - 1) }), 400_000, NOW)).toBe('תוקף הקופון פג');
      expect(couponError(coupon({ active: false }), 400_000, NOW)).toBe('תוקף הקופון פג');
      // Not started yet has its own message (owner ruling R21).
      expect(couponError(coupon({ startsAt: new Date(NOW.getTime() + DAY) }), 400_000, NOW)).toBe(
        'הקופון עוד לא בתוקף',
      );
      expect(couponError(coupon({ usageLimit: 1, usedCount: 1 }), 400_000, NOW)).toBe('הקופון נוצל במלואו');
      expect(couponError(coupon({ minSubtotal: 500_000 }), 400_000, NOW)).toBe('הקופון תקף מסכום של 5,000 ₪');
      expect(couponError(coupon({ minSubtotal: 123_456 }), 0, NOW)).toBe('הקופון לא חל על המוצרים בסל');
      expect(couponError(coupon({ minSubtotal: 400_000 }), 400_000, NOW)).toBeNull();
      expect(couponProblem(coupon(), 10_000, NOW)).toBeNull();
    });
  });

  describe('member prices and members-only promotions (decisions 92, 94)', () => {
    /** 4,500 ₪ at its member price, plus a 1,000 ₪ table at the regular price. */
    const memberSofa = line(1, [10, 11], 450_000, true);
    const MIXED = [memberSofa, line(2, [20], 100_000)];

    it('a line at its member price is not eligible unless the promotion applies to member prices', () => {
      expect(eligibleSubtotal(rule(), MIXED)).toBe(100_000);
      expect(eligibleSubtotal(rule({ appliesToMemberPrices: true }), MIXED)).toBe(550_000);
      expect(evaluateDiscount(MIXED, [rule({ value: 20 })], null, NOW, { isMember: true }).applied?.amount).toBe(
        20_000,
      );
      expect(
        evaluateDiscount(MIXED, [rule({ value: 20, appliesToMemberPrices: true })], null, NOW, { isMember: true })
          .applied?.amount,
      ).toBe(110_000);
    });

    it('the minimum counts the eligible lines only', () => {
      const min = rule({ discountType: 'fixed', value: 10_000, minSubtotal: 200_000 });
      expect(evaluateDiscount(MIXED, [min], null, NOW, { isMember: true }).applied).toBeNull();
      const onAll = { ...min, appliesToMemberPrices: true };
      expect(evaluateDiscount(MIXED, [onAll], null, NOW, { isMember: true }).applied?.amount).toBe(10_000);
      const code = coupon({ minSubtotal: 200_000 });
      expect(evaluateDiscount(MIXED, [], code, NOW, { isMember: true }).couponProblem).toBe('below_minimum');
    });

    it('a members-only automatic promotion is ignored for a guest and applies to a member', () => {
      const members = rule({ value: 10, membersOnly: true });
      expect(evaluateDiscount(LINES, [members], null, NOW, { isMember: false }).applied).toBeNull();
      expect(evaluateDiscount(LINES, [members], null, NOW).applied).toBeNull();
      expect(evaluateDiscount(LINES, [members], null, NOW, { isMember: true }).applied?.amount).toBe(40_000);
    });

    it('a members-only coupon entered by a guest is refused with members_only', () => {
      const code = coupon({ membersOnly: true });
      const guest = evaluateDiscount(LINES, [], code, NOW, { isMember: false });
      expect(guest).toMatchObject({ applied: null, couponOutcome: 'invalid', couponProblem: 'members_only' });
      expect(evaluateDiscount(LINES, [], code, NOW, { isMember: true }).couponOutcome).toBe('applied');
      expect(couponProblem(code, 400_000, NOW)).toBe('members_only');
      expect(couponProblem(code, 400_000, NOW, { isMember: true })).toBeNull();
      expect(couponError(code, 400_000, NOW)).toBe('הקופון מיועד לחברי מועדון בלבד. התחברו כדי להשתמש בו');
    });

    it('a members-only coupon works once per account', () => {
      const used = coupon({ membersOnly: true, usedByAccount: 1 });
      expect(couponProblem(used, 400_000, NOW, { isMember: true })).toBe('exhausted');
      expect(evaluateDiscount(LINES, [], used, NOW, { isMember: true }).couponProblem).toBe('exhausted');
      expect(couponProblem({ ...used, usedByAccount: 0 }, 400_000, NOW, { isMember: true })).toBeNull();
      // Only members-only coupons are limited per account.
      expect(couponProblem(coupon({ usedByAccount: 3 }), 400_000, NOW)).toBeNull();
    });
  });

  describe('sale prices (decision 122, ruling R1)', () => {
    /** A 2,100 ₪ sofa and a 1,700 ₪ bed at their sale prices, and a 500 ₪ lamp at its regular price. */
    const saleSofa = line(1, [10], 210_000, false, true);
    const saleBed = line(2, [30], 170_000, false, true);
    const lamp = line(3, [40], 50_000);

    it('switch on: sale lines count; off: they are left out, of the minimum too', () => {
      expect(eligibleSubtotal(rule(), [saleSofa, saleBed, lamp])).toBe(430_000);
      expect(eligibleSubtotal(rule({ appliesToSalePrices: false }), [saleSofa, saleBed, lamp])).toBe(50_000);
      const min = rule({ appliesToSalePrices: false, discountType: 'fixed', value: 10_000, minSubtotal: 100_000 });
      expect(evaluateDiscount([saleSofa, saleBed, lamp], [min], null, NOW).applied).toBeNull();
      expect(
        evaluateDiscount([saleSofa, lamp], [{ ...min, appliesToSalePrices: true }], null, NOW).applied?.amount,
      ).toBe(10_000);
    });

    it('an automatic promotion with the switch off gives nothing on a cart of sale lines', () => {
      const result = evaluateDiscount([saleSofa, saleBed], [rule({ appliesToSalePrices: false })], null, NOW);
      expect(result).toMatchObject({ applied: null, couponOutcome: 'none', couponProblem: null });
    });

    it('a coupon with the switch off on a cart of only sale lines is invalid with sale_prices, not a ₪0 discount', () => {
      const code = coupon({ value: 10, appliesToSalePrices: false });
      const result = evaluateDiscount([saleSofa, saleBed], [], code, NOW);
      expect(result).toMatchObject({ applied: null, couponOutcome: 'invalid', couponProblem: 'sale_prices' });
      expect(couponProblem(code, eligibility(code, [saleSofa, saleBed]), NOW)).toBe('sale_prices');
      expect(couponError(code, eligibility(code, [saleSofa, saleBed]), NOW)).toBe('הקופון לא חל על מוצרים במחיר מבצע');
      // With a regular line too, it applies to that line only.
      expect(evaluateDiscount([saleSofa, saleBed, lamp], [], code, NOW).applied?.amount).toBe(5_000);
    });

    it('a coupon that targets nothing in the cart, sale lines or not, stays not_applicable', () => {
      const code = coupon({ appliesToSalePrices: false, target: 'products', targetIds: [99] });
      expect(evaluateDiscount([saleSofa, lamp], [], code, NOW).couponProblem).toBe('not_applicable');
      expect(eligibility(code, [saleSofa, lamp])).toEqual({ subtotal: 0, saleExcluded: false });
      // Only the sale line is targeted: the exclusion is the reason.
      const sofaOnly = { ...code, targetIds: [1] };
      expect(eligibility(sofaOnly, [saleSofa, lamp])).toEqual({ subtotal: 0, saleExcluded: true });
      // A plain number (no line detail) keeps the old reason.
      expect(couponProblem(code, 0, NOW)).toBe('not_applicable');
    });
  });
});
