import type { CartPricingKind } from '@hg/models';
import type { DiscountLine, DiscountResult } from './discount-engine.js';
import type { SalePrice } from './sale-price.js';

/**
 * The one pricing function of a cart (spec §5.1, decision 92): the cart view, the website checkout and the store
 * checkout all turn unit prices into line totals, subtotal, discount and total here, and nowhere else. Pure: the
 * caller's `evaluate` runs the discount engine (with the database's promotions) on the lines it is given.
 *
 * - The guest unit price of a line is its sale unit price (`salePrice.unitPrice`, decision 118): the variant's price
 *   when no sale applies. A line is `atSalePrice` when a sale applies to it and it is not at its member price.
 * - A guest (`isMember: false`): guest unit prices on every line, one evaluation.
 * - A member (a signed-in account, or a store cart's confirmed customer): two evaluations of the whole cart —
 *   (a) the member price on each line whose member price is strictly below its guest unit price (`atMemberPrice`;
 *   decision 123: the lower of the two, never both), the guest unit price on the others;
 *   (b) guest unit prices on every line —
 *   each with its one best discount (decision 70); the lower `subtotal − discount` wins, a tie goes to member pricing.
 *   A cart without any line where the member price is lower is just (b), reported as `regular`.
 *
 * Totals are before shipping. Money in agorot.
 */

export interface PricingLine {
  productId: number;
  /** The product's category and every category above it, root first. */
  categoryPathIds: number[];
  /** The quantity bought (the caller's: clamped for the cart view, stored for checkout). */
  quantity: number;
  /** The variant's current regular unit price (before any sale). */
  price: number;
  /** The variant's member price; null when it has none. */
  memberPrice: number | null;
  /** The sale helper's result for the variant now (`salePrice` in sale-price.ts): the guest unit price. */
  salePrice: SalePrice;
}

export interface PricedLine {
  /** The unit price charged. */
  unitPrice: number;
  /** `unitPrice` is the member price. */
  atMemberPrice: boolean;
  /** `unitPrice` is a sale price (a sale applies and the line is not at its member price). */
  atSalePrice: boolean;
  /** The sale promotion behind `atSalePrice`; null otherwise. */
  salePromotionId: number | null;
  /**
   * The price shown struck through: at the member price, the guest unit price it beats; otherwise the sale helper's
   * `struck` (the compare-at price or the regular price under a sale); null when nothing is struck.
   */
  struckUnitPrice: number | null;
  /** `unitPrice × quantity`. */
  lineTotal: number;
}

export interface CartPricing<D extends DiscountResult = DiscountResult> {
  pricing: CartPricingKind;
  /** In the order of the input lines. */
  lines: PricedLine[];
  subtotal: number;
  /** The winning run's evaluation. */
  discount: D;
  /** `subtotal − discount`, before shipping. */
  total: number;
}

export interface PriceCartInput<D extends DiscountResult> {
  lines: PricingLine[];
  isMember: boolean;
  /** The discount engine on these lines (called once for a guest, at most twice for a member, one after the other). */
  evaluate: (lines: DiscountLine[]) => Promise<D>;
}

export async function priceCart<D extends DiscountResult>(input: PriceCartInput<D>): Promise<CartPricing<D>> {
  const { lines, isMember, evaluate } = input;
  const regular = await run(
    lines.map((l) => priced(l, false)),
    lines,
    evaluate,
    'regular',
  );
  if (!isMember || !lines.some(memberPriceLower)) return regular;
  const member = await run(
    lines.map((l) => priced(l, memberPriceLower(l))),
    lines,
    evaluate,
    'member',
  );
  if (member.total > regular.total) return regular;
  return { ...member, discount: couponBeaten(member.discount, regular.discount) };
}

/**
 * The guest hint (spec §9): what a member would pay less for the same cart — `guest.total − member.total` — or null
 * when a member would not pay less. `member` is the same cart priced with `isMember: true`.
 */
export function memberSavings(guest: CartPricing, member: CartPricing): number | null {
  const savings = guest.total - member.total;
  return savings > 0 ? savings : null;
}

/**
 * Every line at its guest unit price (the sale price when a sale applies), as the engine sees it (coupon entry: the
 * most lenient eligibility).
 */
export function regularDiscountLines(lines: PricingLine[]): DiscountLine[] {
  return lines.map((l) => discountLine(l, priced(l, false)));
}

/**
 * Every line as a member's run prices it (`priceCart` run (a)): the member price where it is below the guest unit price,
 * the guest unit price elsewhere. Coupon entry for a member checks these too (a coupon may fit only there).
 */
export function memberDiscountLines(lines: PricingLine[]): DiscountLine[] {
  return lines.map((l) => discountLine(l, priced(l, memberPriceLower(l))));
}

/** A member's run differs from the guest run: some line has a member price below its guest unit price. */
export function hasMemberPricedLine(lines: PricingLine[]): boolean {
  return lines.some(memberPriceLower);
}

/** A line left out of the totals (unavailable), shown at its guest unit price (its sale price when a sale applies). */
export function unpricedLine(line: PricingLine): PricedLine {
  return priced(line, false);
}

/** The member price is below the guest unit price (decision 123): only then is a member's line at its member price. */
function memberPriceLower(line: PricingLine): boolean {
  return line.memberPrice !== null && line.memberPrice < line.salePrice.unitPrice;
}

function priced(line: PricingLine, atMemberPrice: boolean): PricedLine {
  const sale = line.salePrice;
  const unitPrice = atMemberPrice ? line.memberPrice! : sale.unitPrice;
  const atSalePrice = !atMemberPrice && sale.salePromotionId !== null;
  return {
    unitPrice,
    atMemberPrice,
    atSalePrice,
    salePromotionId: atSalePrice ? sale.salePromotionId : null,
    struckUnitPrice: atMemberPrice ? sale.unitPrice : sale.struck,
    lineTotal: unitPrice * line.quantity,
  };
}

function discountLine(line: PricingLine, p: PricedLine): DiscountLine {
  return {
    productId: line.productId,
    categoryPathIds: line.categoryPathIds,
    lineTotal: p.lineTotal,
    atMemberPrice: p.atMemberPrice,
    atSalePrice: p.atSalePrice,
  };
}

async function run<D extends DiscountResult>(
  pricedLines: PricedLine[],
  lines: PricingLine[],
  evaluate: (lines: DiscountLine[]) => Promise<D>,
  pricing: CartPricingKind,
): Promise<CartPricing<D>> {
  const discount = await evaluate(pricedLines.map((p, i) => discountLine(lines[i], p)));
  const subtotal = pricedLines.reduce((sum, l) => sum + l.lineTotal, 0);
  return { pricing, lines: pricedLines, subtotal, discount, total: subtotal - (discount.applied?.amount ?? 0) };
}

/**
 * Member pricing won but the entered coupon failed there for a reason that depends on the lines (it does not apply to
 * member prices, or their lower subtotal is below its minimum, or what it would target there is at sale prices): the
 * coupon is reported as the regular run saw it, as coupon entry checks it — valid there (applied, or beaten by an
 * automatic promotion) → `lost` (beaten by member pricing); invalid there too → that run's reason (so `sale_prices`,
 * the same in both runs, is reported as itself).
 */
function couponBeaten<D extends DiscountResult>(winner: D, regular: D): D {
  if (winner.couponOutcome !== 'invalid' || !LINE_PROBLEMS.has(winner.couponProblem)) return winner;
  if (regular.couponOutcome === 'invalid') return { ...winner, couponProblem: regular.couponProblem };
  return { ...winner, couponOutcome: 'lost_to_automatic', couponProblem: 'lost_to_member_prices' };
}

const LINE_PROBLEMS: ReadonlySet<DiscountResult['couponProblem']> = new Set([
  'not_applicable',
  'below_minimum',
  'sale_prices',
]);
