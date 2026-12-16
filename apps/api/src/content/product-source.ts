import type { HomeCategoryTile, ProductCard, ProductSort, ProductSource } from '@hg/models';
import type { CatalogSnapshot, SnapshotCategory, SnapshotProduct } from '../catalog/catalog-snapshot.js';
import { onSale, salePricer, sortUnfiltered, toCard, type Pricer } from '../catalog/product-query.js';
import { promotionEnded, type PromotionRule } from '../promotions/discount-engine.js';
import type { SaleRule } from '../promotions/sale-price.js';

/**
 * Product sources (Phase 8 §4.6, §9 "Promotion source", decision 98): what a home product row and a landing-page grid
 * (Task 11) show. Pure: the catalog snapshot (only products shown on the site, decisions 60 / 62), the promotions and
 * the clock come from the caller, so cards follow the catalog snapshot's own refresh.
 */

/**
 * A promotion as the source reads it: the automatic promotions with their uses (`PromotionsService.automatic`, the
 * same read the cart prices with), so "used up" means the same thing here as at checkout.
 */
export type LivePromotion = PromotionRule;

export interface ProductSourceOptions {
  /** Most cards to return. */
  limit: number;
  now: Date;
  promotions: readonly LivePromotion[];
  /** The live sale rules (`PromotionsService.saleRules`): cards show the sale price (decisions 118-119). */
  saleRules: readonly SaleRule[];
}

/** Whether two product sources are the same choice (kind and its id / product ids in order), field by field. */
export function sameSource(a: ProductSource, b: ProductSource): boolean {
  if (a.kind === 'manual') {
    return (
      b.kind === 'manual' &&
      a.productIds.length === b.productIds.length &&
      a.productIds.every((id, i) => id === b.productIds[i])
    );
  }
  if (a.kind === 'category' || a.kind === 'room' || a.kind === 'promotion') {
    return b.kind === a.kind && b.id === a.id;
  }
  return a.kind === b.kind;
}

/**
 * A promotion a source may show: automatic, not members-only, on categories or products (never the whole order),
 * active and inside its dates now, and not used up.
 */
export function promotionUsable(promotion: LivePromotion, now: Date): boolean {
  return (
    promotion.kind === 'automatic' &&
    !promotion.membersOnly &&
    promotion.target !== 'order' &&
    !promotionEnded(promotion, now)
  );
}

/** Whether a promotion a source names shows now: a usable automatic one, or a live sale price (D3). */
export function promotionLive(
  id: number,
  automatic: readonly LivePromotion[],
  saleRules: readonly SaleRule[],
  now: Date,
): boolean {
  if (saleRules.some((r) => r.id === id)) return true;
  const promotion = automatic.find((p) => p.id === id);
  return promotion !== undefined && promotionUsable(promotion, now);
}

/**
 * The cards of a source, in its order, at most `limit`: best sellers / newest like `/api/products?sort=…`; a category
 * (with its sub-categories) or a room in the default listing order ("recommended"); a promotion's target products in
 * that order, only while the promotion is usable (`promotionUsable`, else none) — a `sale_price` promotion while it
 * is among the live sale rules; `sale`: every product with a displayed discount, biggest discount first, its cards
 * priced from the discounted variants only; manual ids in the given order, ids not shown on the site dropped (and
 * repeats once). A category or room that is gone or hidden gives none.
 */
export function resolveProductSource(
  snapshot: CatalogSnapshot,
  source: ProductSource,
  opts: ProductSourceOptions,
): ProductCard[] {
  const limit = Math.max(0, Math.floor(opts.limit));
  const price = salePricer(snapshot, opts.saleRules);
  const cards = (products: SnapshotProduct[]) =>
    products.slice(0, limit).map((p) => toCard(snapshot, p, p.variants, opts.now, undefined, price));
  const ranked = (products: SnapshotProduct[], sort: ProductSort) =>
    cards(sortUnfiltered(products, sort, opts.now, price));

  switch (source.kind) {
    case 'bestsellers':
    case 'newest':
      return ranked(snapshot.products, source.kind);
    case 'sale':
      return saleCards(snapshot, limit, opts.now, price);
    case 'category': {
      const category = snapshot.categoriesById.get(source.id);
      return category ? ranked(productsOfCategory(snapshot, category), 'recommended') : [];
    }
    case 'room': {
      const room = roomById(snapshot, source.id);
      return room
        ? ranked(
            snapshot.products.filter((p) => p.roomSlugs.has(room.slug)),
            'recommended',
          )
        : [];
    }
    case 'promotion': {
      const sale = opts.saleRules.find((r) => r.id === source.id);
      if (sale) return ranked(promotionProducts(snapshot, sale), 'recommended');
      const promotion = opts.promotions.find((p) => p.id === source.id);
      if (!promotion || !promotionUsable(promotion, opts.now)) return [];
      return ranked(promotionProducts(snapshot, promotion), 'recommended');
    }
    case 'manual': {
      const byId = new Map(snapshot.products.map((p) => [p.id, p]));
      const picked = [...new Set(source.productIds)].map((id) => byId.get(id)).filter((p) => p !== undefined);
      return cards(picked);
    }
  }
}

/**
 * The `sale` source (D3): products with at least one variant at a displayed discount, the biggest percent first (ties
 * in the default order); each card is priced from its discounted variants only, as on `/sale`.
 */
function saleCards(snapshot: CatalogSnapshot, limit: number, now: Date, price: Pricer): ProductCard[] {
  const percentOf = new Map<number, number>();
  const discounted = new Map<number, SnapshotProduct['variants']>();
  for (const p of snapshot.products) {
    const variants = p.variants.filter((v) => onSale(price(p, v)));
    if (!variants.length) continue;
    discounted.set(p.id, variants);
    percentOf.set(p.id, Math.max(...variants.map((v) => price(p, v).percent ?? 0)));
  }
  const ordered = sortUnfiltered(
    snapshot.products.filter((p) => discounted.has(p.id)),
    'recommended',
    now,
    price,
  );
  // A stable sort keeps the default order within one percent.
  ordered.sort((a, b) => percentOf.get(b.id)! - percentOf.get(a.id)!);
  return ordered.slice(0, limit).map((p) => toCard(snapshot, p, discounted.get(p.id)!, now, undefined, price));
}

/** Whether the snapshot has any product with a displayed discount (the "מבצעים" tile, D3). */
export function hasSaleProducts(snapshot: CatalogSnapshot, saleRules: readonly SaleRule[]): boolean {
  const price = salePricer(snapshot, saleRules);
  return snapshot.products.some((p) => p.variants.some((v) => onSale(price(p, v))));
}

/** "לכל המוצרים" of a source: its listing page for a category or a room that is shown, `/sale` and `/new` for the sale
 * and newest sources, else null (spec §9). */
export function productSourceLink(snapshot: CatalogSnapshot, source: ProductSource): string | null {
  if (source.kind === 'sale') return '/sale';
  if (source.kind === 'newest') return '/new';
  if (source.kind === 'category') {
    const category = snapshot.categoriesById.get(source.id);
    return category && productsOfCategory(snapshot, category).length > 0 ? `/category/${category.slug}` : null;
  }
  if (source.kind === 'room') {
    const room = roomById(snapshot, source.id);
    return room && snapshot.products.some((p) => p.roomSlugs.has(room.slug)) ? `/room/${room.slug}` : null;
  }
  return null;
}

/**
 * A furniture-type tile (§4.6, same rule as today's home page): the photo of the category's first product in the
 * default listing order (what `/api/products?category=<slug>&pageSize=1` returns first); null when the category is
 * gone, hidden or has no product shown.
 */
export function categoryTile(snapshot: CatalogSnapshot, categoryId: number, now: Date): HomeCategoryTile | null {
  const category = snapshot.categoriesById.get(categoryId);
  if (!category) return null;
  // "recommended" does not look at prices, so no sale rules are needed here.
  const [first] = sortUnfiltered(productsOfCategory(snapshot, category), 'recommended', now, salePricer(snapshot, []));
  if (!first) return null;
  return { slug: category.slug, nameHe: category.nameHe, image: first.image };
}

function productsOfCategory(snapshot: CatalogSnapshot, category: SnapshotCategory): SnapshotProduct[] {
  return snapshot.products.filter((p) => category.descendantIds.has(p.categoryId));
}

function roomById(snapshot: CatalogSnapshot, id: number) {
  return [...snapshot.rooms.values()].find((r) => r.id === id);
}

/** The products a promotion targets, as the discount engine counts them: a category includes its sub-categories. */
function promotionProducts(
  snapshot: CatalogSnapshot,
  promotion: Pick<LivePromotion, 'target' | 'targetIds'> | Pick<SaleRule, 'target' | 'targetIds'>,
): SnapshotProduct[] {
  const targets = new Set(promotion.targetIds);
  if (promotion.target === 'products') return snapshot.products.filter((p) => targets.has(p.id));
  return snapshot.products.filter((p) =>
    (snapshot.categoriesById.get(p.categoryId)?.pathIds ?? []).some((id) => targets.has(id)),
  );
}
