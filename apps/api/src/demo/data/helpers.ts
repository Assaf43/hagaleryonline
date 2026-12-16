/**
 * Shared bits of the demo data (decision 114): the name marker, photo ids by convention, SKUs and care texts.
 */

/** Every demo promotion and banner name starts with this (spec §4.3–4.4, the removal marker). */
export const DEMO_PROMO_PREFIX = 'הדגמה:';

/** SKU prefix of every demo variant (spec §6). */
export const DEMO_SKU_PREFIX = 'DEMO-';

/**
 * Photo ids of a product by the manifest convention: the clean product photo first (`<slug>-clean`, decision 116),
 * then the room photos: one colour-linked photo per colour (`<slug>-<colour>`) when the product comes in several
 * colours, otherwise two product-level photos (`<slug>-1`, `<slug>-2`).
 */
export function photoIds(slug: string, colors: string[]): string[] {
  return [
    `${slug}-clean`,
    ...(colors.length > 1 ? colors.map((color) => `${slug}-${color}`) : [`${slug}-1`, `${slug}-2`]),
  ];
}

/**
 * The SKUs of a product's variants, in the loader's order (size → colour → fabric → side, like the dev seed):
 * `DEMO-<MODEL>-<width>-<COLOUR>[-<FABRIC>][-<SIDE>]`. Used for the new products and for the dev-seed products the
 * demo recreates on a fresh database.
 */
export function demoVariantSkus(product: {
  modelName: string;
  sizes: { width: number }[];
  colors: string[];
  fabrics?: string[];
  sides?: string[];
}): string[] {
  const skus: string[] = [];
  for (const size of product.sizes)
    for (const color of product.colors)
      for (const fabric of product.fabrics ?? [null])
        for (const side of product.sides ?? [null])
          skus.push(
            [DEMO_SKU_PREFIX + product.modelName, size.width, color, fabric, side]
              .filter((part) => part !== null)
              .join('-')
              .toUpperCase(),
          );
  return skus;
}

/** Care texts, one per material family (new copy, reused across products). */
export const CARE = {
  wood: 'ניקוי במטלית יבשה או לחה מעט. להימנע מחומרי ניקוי שוחקים, מחום ישיר ומשמש חזקה.',
  upholstery: 'שאיבת אבק פעם בשבוע. כתמים: מטלית לחה וסבון עדין, בלי לשפשף.',
  metal: 'ניקוי במטלית רכה ולחה מעט וייבוש מיד. בלי חומרי ניקוי שוחקים.',
  mirror: 'זכוכית: תרסיס לניקוי חלונות על מטלית, לא ישירות על המראה. המסגרת: מטלית יבשה.',
  rattan: 'ניקוי אבק במברשת רכה. להרחיק ממקורות חום וממים עומדים.',
  rug: 'שאיבת אבק בלי מברשת מסתובבת. כתמים: לספוג מיד במטלית לחה, בלי לשפשף.',
  lamp: 'לנתק מהחשמל לפני הניקוי. ניקוי במטלית יבשה בלבד.',
  kids: 'ניקוי במטלית לחה וסבון עדין. כדאי לבדוק את חיזוק הברגים פעם בכמה חודשים.',
} as const;
