import type { DemoAttributeValue, DemoCategory } from '../demo-types.js';

const STORAGE = ['color', 'material', 'storage-type', 'style'];
const TABLES = ['color', 'material', 'shape', 'style'];
const SEATING = ['color', 'material', 'style'];

/**
 * The 15 new top-level furniture types (spec §4.1), all flat, filtering by the existing closed lists. `rooms` is the
 * room each type is made for; the menu itself comes from the products' rooms.
 */
export const DEMO_CATEGORIES: DemoCategory[] = [
  { slug: 'beds', nameHe: 'מיטות', attributes: ['color', 'material', 'features', 'style'], rooms: ['bedroom'] },
  { slug: 'nightstands', nameHe: 'שידות לילה', attributes: STORAGE, rooms: ['bedroom'] },
  { slug: 'dressers', nameHe: 'קומודות', attributes: STORAGE, rooms: ['bedroom'] },
  { slug: 'wardrobes', nameHe: 'ארונות בגדים', attributes: STORAGE, rooms: ['bedroom'] },
  { slug: 'mirrors', nameHe: 'מראות', attributes: TABLES, rooms: ['bedroom'] },
  { slug: 'dining-tables', nameHe: 'שולחנות אוכל', attributes: TABLES, rooms: ['dining'] },
  { slug: 'dining-chairs', nameHe: 'כיסאות אוכל', attributes: SEATING, rooms: ['dining'] },
  { slug: 'bar-stools', nameHe: 'כיסאות בר', attributes: SEATING, rooms: ['dining'] },
  { slug: 'display-cabinets', nameHe: 'ויטרינות', attributes: STORAGE, rooms: ['dining'] },
  {
    slug: 'desks',
    nameHe: 'שולחנות עבודה',
    attributes: ['color', 'material', 'storage-type', 'style'],
    rooms: ['home-office'],
  },
  {
    slug: 'office-chairs',
    nameHe: 'כיסאות עבודה',
    attributes: ['color', 'material', 'features', 'style'],
    rooms: ['home-office'],
  },
  { slug: 'bookcases', nameHe: 'ספריות ומדפים', attributes: STORAGE, rooms: ['home-office'] },
  { slug: 'kids-beds', nameHe: 'מיטות ילדים', attributes: ['color', 'material', 'features', 'style'], rooms: ['kids'] },
  {
    slug: 'kids-tables-chairs',
    nameHe: 'שולחנות וכיסאות ילדים',
    attributes: ['color', 'material', 'shape'],
    rooms: ['kids'],
  },
  { slug: 'kids-storage', nameHe: 'אחסון לילדים', attributes: ['color', 'material', 'storage-type'], rooms: ['kids'] },
];

/** Closed-list values the new products need that the dev seed does not have (created only when missing). */
export const DEMO_ATTRIBUTE_VALUES: DemoAttributeValue[] = [
  { attribute: 'material', code: 'rattan', labelHe: 'ראטן' },
  { attribute: 'material', code: 'pine', labelHe: 'עץ אורן' },
  { attribute: 'material', code: 'upholstery', labelHe: 'ריפוד בד' },
  { attribute: 'material', code: 'mesh', labelHe: 'רשת' },
];
