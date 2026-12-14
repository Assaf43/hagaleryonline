import type { DemoPromotion } from '../demo-types.js';
import { DEMO_PROMO_PREFIX } from './helpers.js';

/** Name of the bedroom sale; the home row and the landing page refer to it. */
export const BEDROOM_SALE_NAME = `${DEMO_PROMO_PREFIX} מבצע חדר שינה`;

/**
 * Spec §4.3: an automatic 15% bedroom sale and the NESTO10 coupon (10%, minimum ₪2,000), both from `load` for 60
 * days. Neither is members-only. The sale also applies to member prices (decision 92), so a member's bedroom item gets
 * the 15% on the member price and a member never pays more than a guest; the coupon does not.
 */
export const DEMO_PROMOTIONS: DemoPromotion[] = [
  {
    nameHe: BEDROOM_SALE_NAME,
    kind: 'automatic',
    discountType: 'percent',
    value: 15,
    target: 'categories',
    targetSlugs: ['beds', 'nightstands', 'dressers', 'wardrobes', 'mirrors'],
    minSubtotal: 0,
    appliesToMemberPrices: true,
    startsInDays: 0,
    endsInDays: 60,
  },
  {
    nameHe: `${DEMO_PROMO_PREFIX} קופון NESTO10`,
    kind: 'coupon',
    code: 'NESTO10',
    discountType: 'percent',
    value: 10,
    target: 'order',
    targetSlugs: [],
    minSubtotal: 2000,
    appliesToMemberPrices: false,
    startsInDays: 0,
    endsInDays: 60,
  },
];
