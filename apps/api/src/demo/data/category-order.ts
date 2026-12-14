/**
 * Seed top-level categories that `load` moves after every demo top-level category (decision 114). Ordering is global
 * (`Category.sortOrder` drives the menu, a room's category strip and the home rows), and the cross-links put these
 * shared accessories into the new rooms, so left in place they would lead every new room before its own furniture.
 * Their relative order stays; every other category keeps its place. A hard-coded list, because the rule is editorial
 * ("accessories last"), not something the data can say.
 */
export const DEMO_TRAILING_SEED_CATEGORIES = ['ottomans', 'cushions', 'throws', 'rugs', 'decor', 'lighting'] as const;
