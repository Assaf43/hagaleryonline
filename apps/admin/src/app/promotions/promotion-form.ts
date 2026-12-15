import {
  COUPON_CODE_PATTERN,
  MAX_COUPON_CODE_LENGTH,
  normalizeCouponCode,
  VALIDITY_DAYS_MAX,
  VALIDITY_DAYS_MIN,
  type AdminPromotion,
  type AdminPromotionInput,
  type DiscountType,
  type PromotionKind,
  type PromotionTarget,
  type RelatedPick,
} from '@hg/models';
import { parseShekels, toShekelText } from '../shipping/shipping-form';
import { MAX_DATE, MIN_DATE, endFields, israelEndToUtc, israelStartToUtc, startFields } from '../core/israel-time';

/**
 * The promotion form (spec §6, ADM-05): amounts typed in whole shekels and sent in agorot, a percent as a whole number,
 * dates in Israel time sent in UTC, the coupon code normalized as the API and the customers' entry do. The
 * fields keep the typed text; these pure functions check it and build the API input.
 */

export interface PromotionForm {
  name: string;
  kind: PromotionKind;
  code: string;
  discountType: DiscountType;
  value: string;
  target: PromotionTarget;
  categoryIds: number[];
  products: RelatedPick[];
  minSubtotal: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  usageLimit: string;
  /** "ימי תוקף" of a personal-code template (spec §5.2): days a code is valid from its issue. */
  validityDays: string;
  active: boolean;
  /** "תבנית הצטרפות" (decision 93): only for a personal-code template. */
  isWelcome: boolean;
  /** "חברי מועדון בלבד" and "חל גם על מחירי מועדון" (decision 92): either kind. */
  membersOnly: boolean;
  appliesToMemberPrices: boolean;
  /** "חל גם על מוצרים במחיר מבצע" (decision 122): coupons, automatic promotions and templates. */
  appliesToSalePrices: boolean;
}

/** The form's fields that can show an error, in the order they appear (the first one gets the focus). */
export const FIELD_ORDER = [
  'name',
  'code',
  'value',
  'targetIds',
  'minSubtotal',
  'startDate',
  'startTime',
  'endDate',
  'endTime',
  'usageLimit',
  'validityDays',
] as const;
export type PromotionField = (typeof FIELD_ORDER)[number];
export type PromotionErrors = Partial<Record<PromotionField, string>>;

/** Element ids of the fields (focus and labels). */
export const FIELD_IDS: Record<PromotionField, string> = {
  name: 'promo-name',
  code: 'promo-code',
  value: 'promo-value',
  targetIds: 'promo-targets',
  minSubtotal: 'promo-min',
  startDate: 'promo-start-date',
  startTime: 'promo-start-time',
  endDate: 'promo-end-date',
  endTime: 'promo-end-time',
  usageLimit: 'promo-limit',
  validityDays: 'promo-validity',
};

/** A sale price takes at most 90% off (spec §6.1; the API refuses more). */
export const SALE_PERCENT_MAX = 90;

export const MESSAGES = {
  name: 'חובה לתת שם למבצע',
  codeRequired: 'חובה למלא קוד קופון',
  codePattern: `אותיות באנגלית או בעברית, ספרות, מקף או קו תחתון, עד ${MAX_COUPON_CODE_LENGTH} תווים`,
  codeTaken: 'כבר יש קופון עם הקוד הזה',
  percent: 'מספר שלם בין 1 ל-100',
  salePercent: `מספר שלם בין 1 ל-${SALE_PERCENT_MAX}`,
  fixed: 'סכום בשקלים שלמים, גדול מ-0',
  minSubtotal: 'סכום בשקלים שלמים, 0 ומעלה',
  categories: 'צריך לבחור לפחות קטגוריה אחת',
  products: 'צריך לבחור לפחות מוצר אחד',
  targetGone: 'אחד הפריטים שנבחרו כבר לא קיים. טענו את המסך מחדש ובחרו שוב.',
  date: 'צריך לבחור תאריך',
  dateRange: 'תאריך בין 2000 ל-2100',
  time: 'שעה בפורמט 09:30',
  order: 'הסיום צריך להיות אחרי ההתחלה',
  usageLimit: 'מספר שלם, 1 ומעלה (ריק = ללא הגבלה)',
  validityDays: `מספר שלם בין ${VALIDITY_DAYS_MIN} ל-${VALIDITY_DAYS_MAX}`,
} as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const WHOLE = /^\d+$/;
const MAX_LIMIT = 1_000_000;

/** Agorot of a whole-shekel amount ("150", "150.00"); null when empty; undefined otherwise. */
function wholeShekels(text: string): number | null | undefined {
  const agorot = parseShekels(text);
  return agorot === null || agorot === undefined || agorot % 100 === 0 ? agorot : undefined;
}

export function emptyForm(): PromotionForm {
  return {
    name: '',
    kind: 'coupon',
    code: '',
    discountType: 'percent',
    value: '',
    target: 'order',
    categoryIds: [],
    products: [],
    minSubtotal: '',
    startDate: '',
    startTime: '',
    endDate: '',
    endTime: '',
    usageLimit: '',
    validityDays: '30',
    active: true,
    isWelcome: false,
    membersOnly: false,
    appliesToMemberPrices: false,
    appliesToSalePrices: true,
  };
}

export function toForm(p: AdminPromotion): PromotionForm {
  const start = startFields(p.startsAt);
  const end = endFields(p.endsAt);
  return {
    name: p.name,
    kind: p.kind,
    code: p.code ?? '',
    discountType: p.discountType,
    value: p.discountType === 'percent' ? String(p.value) : toShekelText(p.value),
    target: p.target,
    categoryIds: p.target === 'categories' ? p.targets.map((t) => t.id) : [],
    products:
      p.target === 'products'
        ? p.targets.map((t) => ({
            id: t.id,
            modelName: t.modelName ?? '',
            nameHe: t.nameHe,
            active: t.active,
            thumbnailUrl: t.thumbnailUrl,
          }))
        : [],
    minSubtotal: p.minSubtotal ? toShekelText(p.minSubtotal) : '',
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    usageLimit: p.usageLimit === null ? '' : String(p.usageLimit),
    validityDays: p.validityDays === null ? '30' : String(p.validityDays),
    active: p.active,
    isWelcome: p.isWelcome,
    membersOnly: p.membersOnly,
    appliesToMemberPrices: p.appliesToMemberPrices,
    appliesToSalePrices: p.appliesToSalePrices,
  };
}

function whole(text: string, min: number, max: number): number | undefined {
  const t = text.trim();
  if (!WHOLE.test(t)) return undefined;
  const n = Number(t);
  return n >= min && n <= max ? n : undefined;
}

/** The API input, or null with the errors by field (in form order). */
export function promotionInput(f: PromotionForm): { input: AdminPromotionInput | null; errors: PromotionErrors } {
  const errors: PromotionErrors = {};
  const coupon = f.kind === 'coupon';
  const template = f.kind === 'personal_template';
  // A sale price (decisions 118-119): a percent on categories or products, none of the order-discount fields.
  const sale = f.kind === 'sale_price';
  const discountType: DiscountType = sale ? 'percent' : f.discountType;

  const name = f.name.trim();
  if (!name) errors.name = MESSAGES.name;

  const code = coupon ? normalizeCouponCode(f.code) : null;
  if (coupon && !code) errors.code = MESSAGES.codeRequired;
  else if (code && (code.length > MAX_COUPON_CODE_LENGTH || !COUPON_CODE_PATTERN.test(code)))
    errors.code = MESSAGES.codePattern;

  let value: number | undefined;
  if (discountType === 'percent') {
    value = whole(f.value, 1, sale ? SALE_PERCENT_MAX : 100);
    if (value === undefined) errors.value = sale ? MESSAGES.salePercent : MESSAGES.percent;
  } else {
    const agorot = wholeShekels(f.value);
    value = agorot ? agorot : undefined;
    if (value === undefined) errors.value = MESSAGES.fixed;
  }

  const targetIds =
    f.target === 'categories' ? f.categoryIds : f.target === 'products' ? f.products.map((p) => p.id) : [];
  if ((f.target !== 'order' || sale) && targetIds.length === 0)
    errors.targetIds = f.target === 'products' ? MESSAGES.products : MESSAGES.categories;

  const min = sale ? 0 : wholeShekels(f.minSubtotal);
  if (min === undefined) errors.minSubtotal = MESSAGES.minSubtotal;

  const startsAt = edge(f.startDate, f.startTime, 'startDate', 'startTime', errors, israelStartToUtc);
  const endsAt = edge(f.endDate, f.endTime, 'endDate', 'endTime', errors, israelEndToUtc);
  if (startsAt && endsAt && endsAt <= startsAt && !errors.endDate) errors.endDate = MESSAGES.order;

  let usageLimit: number | null = null;
  if (coupon && f.usageLimit.trim()) {
    const n = whole(f.usageLimit, 1, MAX_LIMIT);
    if (n === undefined) errors.usageLimit = MESSAGES.usageLimit;
    else usageLimit = n;
  }

  let validityDays: number | null = null;
  if (template) {
    const n = whole(f.validityDays, VALIDITY_DAYS_MIN, VALIDITY_DAYS_MAX);
    if (n === undefined) errors.validityDays = MESSAGES.validityDays;
    else validityDays = n;
  }

  const ordered = Object.fromEntries(
    FIELD_ORDER.filter((k) => errors[k]).map((k) => [k, errors[k]]),
  ) as PromotionErrors;
  if (Object.keys(ordered).length) return { input: null, errors: ordered };
  return {
    input: {
      name,
      kind: f.kind,
      code,
      discountType,
      value: value!,
      target: f.target,
      targetIds,
      minSubtotal: min ?? 0,
      startsAt,
      endsAt,
      usageLimit,
      active: f.active,
      validityDays,
      // Always sent: only a template can be the welcome one (the API refuses it elsewhere), and saving any other kind clears it.
      isWelcome: template && f.isWelcome,
      membersOnly: !sale && f.membersOnly,
      appliesToMemberPrices: !sale && f.appliesToMemberPrices,
      // The API stores a sale price itself as true.
      appliesToSalePrices: sale || f.appliesToSalePrices,
    },
    errors: {},
  };
}

/** One date (+ optional time) as ISO UTC; null when empty; an error when the time has no date or is malformed. */
function edge(
  date: string,
  time: string,
  dateField: PromotionField,
  timeField: PromotionField,
  errors: PromotionErrors,
  toUtc: (date: string, time: string) => string,
): string | null {
  const d = date.trim();
  const t = time.trim();
  if (t && !TIME.test(t)) errors[timeField] = MESSAGES.time;
  if (!d) {
    if (t) errors[dateField] = MESSAGES.date;
    return null;
  }
  if (!DATE.test(d)) {
    errors[dateField] = MESSAGES.date;
    return null;
  }
  if (d < MIN_DATE || d > MAX_DATE) {
    errors[dateField] = MESSAGES.dateRange;
    return null;
  }
  return errors[timeField] ? null : toUtc(d, t);
}

/** The form field a 400/409 of the API names (`field`), or null when it is not one the form shows. */
export function serverFieldOf(apiField: string | undefined): PromotionField | null {
  switch (apiField) {
    case 'startsAt':
      return 'startDate';
    case 'endsAt':
      return 'endDate';
    case 'name':
    case 'code':
    case 'value':
    case 'targetIds':
    case 'minSubtotal':
    case 'usageLimit':
    case 'validityDays':
      return apiField;
    default:
      return null;
  }
}
