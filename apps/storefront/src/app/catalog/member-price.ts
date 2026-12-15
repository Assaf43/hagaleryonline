import { Injectable, computed, inject } from '@angular/core';
import type { VariantDetail } from '@hg/models';
import { CustomerStore } from '../account/customer.store';

/** Copy of the club member price (CLB-03, decision 91), kept in one place. */
export const MEMBER_PRICE_LABEL_HE = 'מחיר מועדון';
export const MEMBER_GUEST_LINE_HE = 'חברי מועדון:';
export const MEMBER_JOIN_PREFIX_HE = 'חברי מועדון משלמים';
export const MEMBER_JOIN_LINK_HE = 'התחברות או הצטרפות';
/** Cart hint for a guest: "חברי מועדון היו חוסכים 150 ₪. התחברות או הצטרפות". */
export const MEMBER_SAVINGS_HINT_HE = 'חברי מועדון היו חוסכים';
/** Screen-reader text before a struck-through regular price. */
export const REGULAR_PRICE_SR_HE = 'מחיר רגיל ';
/** Screen-reader text before a struck-through old (compare-at or pre-sale) price. */
export const STRUCK_PRICE_SR_HE = 'במקום ';
/** Before the amount saved off the struck price (decision 119): "חוסכים 1,500 ₪". */
export const SAVINGS_PREFIX_HE = 'חוסכים';

export type MemberLine = { kind: 'guest'; price: number } | { kind: 'member' };

export interface MemberPriceView {
  /** The price shown large: the member price for a member, otherwise the current price. */
  main: number;
  /** The price shown struck through (the old sale price, or for a member the regular/sale price), or null. */
  struck: number | null;
  /** `struck − main` ("חוסכים X ₪"); null when nothing is struck. */
  savings: number | null;
  /** The small line: a guest's "חברי מועדון: <price>" or a member's label; null when there is none. */
  memberLine: MemberLine | null;
  /** The product page's guest box links to sign-in / sign-up. */
  joinLink: boolean;
}

/**
 * What to show for a price (option A, spec §2.2/§4.2). `price` is the displayed guest price — the sale unit price while
 * a sale applies (decisions 118-119) — and `compareAt` the price struck next to it (the server's `struck`), so a member
 * price counts only when strictly below the sale price and a member pays min(member price, sale price) (decision 123). `isMember`: `null` while the browser does not know the viewer
 * yet (and always in the server render) — the regular price only, so nothing personal is in the HTML; `false` a guest;
 * `true` a signed-in customer. Every number is the server's (decision 68); a member price that is not lower than the
 * current price is ignored. `memberRegular`: what a member sees struck — the regular price of the variant that gives the
 * member price (a card's `memberPriceFromRegular`; the same variant's price on the product page), struck only when higher.
 */
export function memberPriceView(
  price: number,
  compareAt: number | null,
  memberPrice: number | null,
  isMember: boolean | null,
  memberRegular: number = price,
): MemberPriceView {
  const struck = compareAt !== null && compareAt > price ? compareAt : null;
  const regular: MemberPriceView = {
    main: price,
    struck,
    savings: struck === null ? null : struck - price,
    memberLine: null,
    joinLink: false,
  };
  if (memberPrice === null || memberPrice >= price || isMember === null) return regular;
  if (isMember) {
    const memberStruck = memberRegular > memberPrice ? memberRegular : null;
    return {
      main: memberPrice,
      struck: memberStruck,
      savings: memberStruck === null ? null : memberStruck - memberPrice,
      memberLine: { kind: 'member' },
      joinLink: false,
    };
  }
  return { ...regular, memberLine: { kind: 'guest', price: memberPrice }, joinLink: true };
}

/**
 * A product-page variant's price view: the displayed (sale) unit price with the server's struck price, and the member
 * price against that sale price (decision 123). The server render and first paint show guest prices (`isMember` null).
 */
export function variantPriceView(v: VariantDetail, isMember: boolean | null): MemberPriceView {
  return memberPriceView(v.salePrice.unitPrice, v.salePrice.struck, v.memberPrice, isMember);
}

/** Who is looking, as `memberPriceView` wants it: decided in the browser from `CustomerStore` only. */
@Injectable({ providedIn: 'root' })
export class Viewer {
  private readonly customer = inject(CustomerStore);
  readonly isMember = computed<boolean | null>(() => (this.customer.ready() ? this.customer.me() !== null : null));
}
