import { ImageKind } from './../src/generated/prisma/client.js';

/**
 * A clean product photo row for a test product: products without one are not shown (decision 116),
 * so the cart, checkout and listings would answer 404 for them. Spread into `prisma.product.create({ data })`.
 */
export const CLEAN_PHOTO = {
  images: { create: [{ url: '/images/placeholder/test.svg', altHe: 'תמונת בדיקה', kind: ImageKind.CUTOUT }] },
};
