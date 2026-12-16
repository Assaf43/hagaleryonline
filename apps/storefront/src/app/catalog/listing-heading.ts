import { BRAND } from '@hg/models';
import type { MenuData } from '../layout/menu-data';

import type { ProductSort } from '@hg/models';

export type ListingKind = 'category' | 'room' | 'search' | 'sale' | 'new';
export interface ListingScope {
  category?: string;
  room?: string;
  q?: string;
  /** `/sale`: products with a struck price (compare-at or a sale price, D3). */
  onSale?: boolean;
}

/** The API scope of a listing page from its route: a slug, the search text, or the whole catalog (`/sale`, `/new`). */
export function listingScope(kind: ListingKind, slug: string, q: string): ListingScope {
  if (kind === 'search') return { q };
  if (kind === 'sale') return { onSale: true };
  if (kind === 'new') return {};
  return { [kind]: slug };
}

/** The page's own order: `/new` lists the newest first; every other listing the recommended order. */
export function listingDefaultSort(kind: ListingKind): ProductSort {
  return kind === 'new' ? 'newest' : 'recommended';
}

/** The page's path without a query (canonical). */
export function listingPath(kind: ListingKind, scope: ListingScope): string {
  if (kind === 'search' || kind === 'sale' || kind === 'new') return `/${kind}`;
  return `/${kind}/${kind === 'room' ? scope.room : scope.category}`;
}

export interface Heading {
  title: string;
  description: string;
  crumbs: { label: string; link: string[] | null }[];
  /** Sub-categories or a room's furniture types, as chips. */
  links: { label: string; slug: string; link: string[]; current: boolean }[];
}

/**
 * Title, description, breadcrumbs and furniture-type links of a category, room or search page, from the menu data.
 * Shared by the page and its route resolver (which prefetches the links' photos, Task 5). Null = unknown slug.
 */
export function listingHeading(
  kind: ListingKind,
  scope: ListingScope,
  query: string,
  menu: Pick<MenuData, 'rooms' | 'pathTo'>,
): Heading | null {
  const home = { label: 'דף הבית', link: ['/'] };
  if (kind === 'sale') {
    return {
      title: 'מבצעים',
      description: `כל המוצרים במבצע ב-${BRAND.name}: מחירים מוזלים, מידות מלאות לכל דגם ומשלוח עד הבית.`,
      crumbs: [home, { label: 'מבצעים', link: null }],
      links: [],
    };
  }
  if (kind === 'new') {
    return {
      title: 'חדש באתר',
      description: `הדגמים החדשים ב-${BRAND.name}: מידות מלאות לכל דגם ומשלוח עד הבית.`,
      crumbs: [home, { label: 'חדש באתר', link: null }],
      links: [],
    };
  }
  if (kind === 'search') {
    const q = query;
    return {
      title: q ? `תוצאות חיפוש: ${q}` : 'חיפוש',
      description: `תוצאות חיפוש ב-${BRAND.name}${q ? ` עבור "${q}"` : ''}.`,
      crumbs: [home, { label: 'חיפוש', link: null }],
      links: [],
    };
  }
  if (kind === 'room') {
    const room = menu.rooms().find((r) => r.slug === scope.room);
    if (!room) return null;
    return {
      title: room.nameHe,
      description: `רהיטים ל${room.nameHe}: ${room.categories.map((c) => c.nameHe).join(', ')}. מידות מלאות לכל דגם ומשלוח עד הבית.`,
      crumbs: [home, { label: room.nameHe, link: null }],
      links: room.categories.map((c) => ({
        label: c.nameHe,
        slug: c.slug,
        link: ['/category', c.slug],
        current: false,
      })),
    };
  }
  const path = menu.pathTo(scope.category ?? '');
  if (!path.length) return null;
  const node = path[path.length - 1];
  const parent = path.length > 1 ? path[path.length - 2] : null;
  // Sub-types of this category, or its siblings when it is a sub-type.
  const group = node.children.length ? node : parent;
  const links = group
    ? [
        { label: `כל ה${group.nameHe}`, slug: group.slug, link: ['/category', group.slug], current: group === node },
        ...group.children.map((c) => ({
          label: c.nameHe,
          slug: c.slug,
          link: ['/category', c.slug],
          current: c === node,
        })),
      ]
    : [];
  return {
    title: node.nameHe,
    description: `${node.nameHe} ב-${BRAND.name}: מידות מלאות לכל דגם, סינון לפי רוחב ועומק, ומשלוח עד הבית.`,
    crumbs: [
      home,
      ...path.map((c, i) => ({ label: c.nameHe, link: i < path.length - 1 ? ['/category', c.slug] : null })),
    ],
    links,
  };
}

/** Longest meta description taken from an intro (D4). */
const DESCRIPTION_MAX = 160;

/** The page's meta description from the admin's intro (D4): whole when short, else cut on a word boundary with "…". */
export function introDescription(intro: string): string {
  if (intro.length <= DESCRIPTION_MAX) return intro;
  const head = intro.slice(0, DESCRIPTION_MAX - 1);
  const space = head.lastIndexOf(' ');
  return `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…`;
}
