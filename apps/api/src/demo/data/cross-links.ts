/**
 * Dev-seed products linked to the new rooms as well (spec §4.1: a product has one category and many rooms), so every
 * room shows accessories; keys are seed slugs, values extra room slugs. `load` adds the links, `remove` drops them.
 */
export const DEMO_CROSS_LINKS: Record<string, string[]> = {
  'shir-floor-lamp': ['bedroom', 'home-office'],
  'ofek-table-lamp': ['bedroom', 'home-office'],
  'dune-jute-rug': ['bedroom', 'dining'],
  'keshet-wool-rug': ['bedroom', 'kids'],
  'moss-boucle-cushion': ['bedroom', 'kids'],
  'lino-linen-cushion': ['bedroom'],
  'eira-wool-throw': ['bedroom'],
  'agam-ceramic-vase': ['dining', 'home-office'],
  'tal-sideboard': ['dining'],
  'negev-sideboard': ['dining'],
  'puff-ottoman': ['bedroom', 'kids'],
};
