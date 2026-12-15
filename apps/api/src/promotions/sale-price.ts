import { isLive } from '../content/content-window.js';
import { percentOffShekels } from './discount-engine.js';

/**
 * Sale prices (decisions 118-119), pure: no database, no clock. A sale rule is a `sale_price` promotion; a variant
 * takes the highest percent among the rules that match it (equal percent -> the lower id). Money in agorot.
 */
export interface SaleRule {
  id: number;
  /** 1-100. */
  percent: number;
  target: 'categories' | 'products';
  targetIds: number[];
  startsAt: Date | null;
  endsAt: Date | null;
}

export interface SaleVariantInput {
  productId: number;
  /** The product's category and every category above it. */
  categoryPathIds: number[];
  price: number;
  compareAtPrice: number | null;
}

export interface SalePrice {
  /** The price charged before member prices and coupons. */
  unitPrice: number;
  /** The price shown struck through; null when nothing is struck. */
  struck: number | null;
  savings: number | null;
  /** Whole percent off `struck`. */
  percent: number | null;
  salePromotionId: number | null;
}

/** The rules whose date window contains `now` (both ends inclusive, as content windows). */
export function liveSaleRules(rules: SaleRule[], now: Date): SaleRule[] {
  return rules.filter((r) => isLive({ startsAt: r.startsAt, endsAt: r.endsAt }, now));
}

function matches(rule: SaleRule, v: SaleVariantInput): boolean {
  return rule.target === 'products'
    ? rule.targetIds.includes(v.productId)
    : v.categoryPathIds.some((id) => rule.targetIds.includes(id));
}

export function salePrice(v: SaleVariantInput, rules: SaleRule[]): SalePrice {
  let best: SaleRule | null = null;
  for (const r of rules) {
    if (!matches(r, v)) continue;
    if (!best || r.percent > best.percent || (r.percent === best.percent && r.id < best.id)) best = r;
  }
  // Below 5 ₪ the shekel rounding can take off more than the price (90% of 0.60 ₪ → 1 ₪): never below 0.
  const unitPrice = best ? Math.max(0, v.price - percentOffShekels(v.price, best.percent)) : v.price;
  // A sale that takes nothing off (it rounds to 0 ₪) is no sale: the line is not at a sale price.
  const salePromotionId = best && unitPrice < v.price ? best.id : null;
  const struck =
    v.compareAtPrice !== null && v.compareAtPrice > unitPrice
      ? v.compareAtPrice
      : salePromotionId !== null
        ? v.price
        : null;
  if (struck === null) return { unitPrice, struck: null, savings: null, percent: null, salePromotionId };
  const savings = struck - unitPrice;
  // Integer-first rounding: round(savings * 100 / struck), half up.
  const percent = Math.floor((savings * 200 + struck) / (struck * 2));
  return { unitPrice, struck, savings, percent, salePromotionId };
}
