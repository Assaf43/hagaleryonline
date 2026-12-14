import type { DemoRoom } from '../demo-types.js';

/** The four new rooms (spec §4.1), after the living room (sort order 0) in the menu. */
export const DEMO_ROOMS: DemoRoom[] = [
  { slug: 'bedroom', nameHe: 'חדר שינה', sortOrder: 1 },
  { slug: 'dining', nameHe: 'פינת אוכל', sortOrder: 2 },
  { slug: 'home-office', nameHe: 'חדר עבודה', sortOrder: 3 },
  { slug: 'kids', nameHe: 'חדר ילדים', sortOrder: 4 },
];
