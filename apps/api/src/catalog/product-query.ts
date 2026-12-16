import type {
  Facet,
  FulfillmentMode,
  ListingHeaderView,
  NumericRange,
  ProductCard,
  ProductListQuery,
  ProductListResponse,
  ProductSort,
  Swatch,
} from '@hg/models';
import { salePrice, type SalePrice, type SaleRule } from '../promotions/sale-price.js';
import { cardBadges, cardImages } from './card-images.js';
import type { CatalogSnapshot, SnapshotProduct, SnapshotVariant } from './catalog-snapshot.js';
import { widthBuckets } from './width-buckets.js';

export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 60;
const NEW_PRODUCT_DAYS = 30;
const FULFILLMENT_ORDER: FulfillmentMode[] = ['in_stock', 'pre_order', 'made_to_order', 'out_of_stock'];

/** A filter that facet counts can leave out: an attribute code or one of the fixed filters. */
type FilterKey = string;
const PRICE = '#price';
const WIDTH = '#width';
const DEPTH = '#depth';
const FULFILLMENT = '#fulfillment';
const ON_SALE = '#on-sale';

export interface ProductQueryContext {
  /** Search hits (product id → relevance) when the query has `q`; undefined = no text search. */
  searchScores?: Map<number, number>;
  now: Date;
  /**
   * The live sale rules (`PromotionsService.saleRules`), read once per request by the caller. Never part of the snapshot:
   * a sale that starts or ends shows without waiting for the snapshot cache (spec §6.1).
   */
  saleRules: readonly SaleRule[];
}

/** A displayed discount: a struck price above the unit price (compare-at, or a live sale price that takes something off). */
export function onSale(sale: SalePrice): boolean {
  return sale.struck !== null && sale.struck > sale.unitPrice;
}

/** A variant's displayed price under the request's sale rules (decisions 118-119). */
export type Pricer = (p: SnapshotProduct, v: SnapshotVariant) => SalePrice;

/**
 * The displayed price of each variant, with the same inputs the cart prices a line with (`cart/cart-lines.ts`: price,
 * compare-at, product id and the category path), so card = product page = cart line (spec §6.1). Memoized per variant
 * for one request.
 */
export function salePricer(snapshot: CatalogSnapshot, rules: readonly SaleRule[]): Pricer {
  const memo = new Map<SnapshotVariant, SalePrice>();
  return (p, v) => {
    let result = memo.get(v);
    if (!result) {
      result = salePrice(
        {
          productId: p.id,
          categoryPathIds: snapshot.categoriesById.get(p.categoryId)?.pathIds ?? [],
          price: v.price,
          compareAtPrice: v.compareAtPrice,
        },
        rules,
      );
      memo.set(v, result);
    }
    return result;
  };
}

/**
 * Filters, facets, sorts and pages the catalog (CAT-03..CAT-09).
 *
 * A product matches when its product-level attributes pass and at least one of its variants
 * passes every variant-level filter (price, size, color, fabric, delivery). Facet counts for a
 * group ignore that group's own selection, so customers can widen a choice (disjunctive facets).
 */
export function queryProducts(
  snapshot: CatalogSnapshot,
  query: ProductListQuery,
  context: ProductQueryContext,
): ProductListResponse {
  const base = baseProducts(snapshot, query, context);
  const price = salePricer(snapshot, context.saleRules);
  const filters = buildFilters(snapshot, query, price);

  const matches = base.filter((p) => matchingVariants(p, filters).length > 0);
  const sorted = sortProducts(matches, query, filters, context, price);

  const pageSize = Math.min(Math.max(query.pageSize ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const page = Math.max(query.page ?? 1, 1);
  const pageItems = sorted.slice((page - 1) * pageSize, page * pageSize);

  return {
    items: pageItems.map((p) =>
      toCard(snapshot, p, matchingVariants(p, filters), context.now, filters.selected.get('color'), price),
    ),
    total: matches.length,
    page,
    pageSize,
    facets: buildFacets(snapshot, base, filters),
    fulfillment: buildFulfillmentFacet(base, filters),
    ranges: {
      price: rangeOf(base, filters, PRICE, (v, p) => price(p, v).unitPrice),
      width: rangeOf(base, filters, WIDTH, (v) => v.widthCm),
      depth: rangeOf(base, filters, DEPTH, (v) => v.depthCm),
    },
    header: listingHeader(snapshot, query),
    widthBuckets: isListingScope(query)
      ? widthBuckets(
          base.map((p) => p.variants.map((v) => v.widthCm)),
          base.map((p) => matchingVariants(p, filters, WIDTH).map((v) => v.widthCm)),
        )
      : [],
  };
}

/** A category or room page (D4): the only listings with a header and width chips (not search, `/sale` or `/new`). */
function isListingScope(query: ProductListQuery): boolean {
  return !!(query.category || query.room) && !query.q && !query.onSale;
}

/** The page's own header (D4): the category's when listing one (never a parent's), else the room's. */
function listingHeader(snapshot: CatalogSnapshot, query: ProductListQuery): ListingHeaderView | null {
  if (!isListingScope(query)) return null;
  if (query.category) return snapshot.categories.get(query.category)?.header ?? null;
  return snapshot.rooms.get(query.room!)?.header ?? null;
}

// ---------- scope: category, room, search ----------

function baseProducts(snapshot: CatalogSnapshot, query: ProductListQuery, context: ProductQueryContext) {
  const category = query.category ? snapshot.categories.get(query.category) : undefined;
  if (query.category && !category) return [];
  if (query.room && !snapshot.rooms.has(query.room)) return [];

  return snapshot.products.filter(
    (p) =>
      (!category || category.descendantIds.has(p.categoryId)) &&
      (!query.room || p.roomSlugs.has(query.room)) &&
      (!context.searchScores || context.searchScores.has(p.id)),
  );
}

// ---------- filters ----------

interface Filters {
  /** Product-level attribute filters: code → accepted value codes. */
  productAttrs: Map<string, Set<string>>;
  /** Variant-level checks, keyed so a facet can leave its own one out. */
  variantChecks: Map<FilterKey, VariantCheck>;
  /** Selected values per attribute code and for delivery, to flag them in the facets. */
  selected: Map<FilterKey, Set<string>>;
}

type VariantCheck = (v: SnapshotVariant, p: SnapshotProduct) => boolean;
type VariantPick = (v: SnapshotVariant, p: SnapshotProduct) => number;

function buildFilters(snapshot: CatalogSnapshot, query: ProductListQuery, price: Pricer): Filters {
  const productAttrs = new Map<string, Set<string>>();
  const variantChecks = new Map<FilterKey, VariantCheck>();
  const selected = new Map<FilterKey, Set<string>>();

  for (const [code, values] of Object.entries(query.attributes ?? {})) {
    const attribute = snapshot.attributes.get(code);
    if (!attribute || values.length === 0) continue;
    const accepted = new Set(values);
    selected.set(code, accepted);
    if (attribute.scope === 'product') productAttrs.set(code, accepted);
    else variantChecks.set(code, (v) => accepted.has(v.options.get(code) ?? ''));
  }

  // The price the customer sees (decision 119, Review Focus 5).
  addRange(variantChecks, PRICE, query.minPrice, query.maxPrice, (v, p) => price(p, v).unitPrice);
  addRange(variantChecks, WIDTH, query.minWidth, query.maxWidth, (v) => v.widthCm);
  addRange(variantChecks, DEPTH, query.minDepth, query.maxDepth, (v) => v.depthCm);

  // `/sale` (D3): only variants with a displayed discount, so cards, facets and price ranges count just those.
  if (query.onSale) variantChecks.set(ON_SALE, (v, p) => onSale(price(p, v)));

  if (query.fulfillment?.length) {
    const accepted = new Set<string>(query.fulfillment);
    selected.set(FULFILLMENT, accepted);
    variantChecks.set(FULFILLMENT, (v) => accepted.has(v.fulfillment));
  }

  return { productAttrs, variantChecks, selected };
}

function addRange(
  checks: Filters['variantChecks'],
  key: FilterKey,
  min: number | undefined,
  max: number | undefined,
  pick: VariantPick,
) {
  if (min === undefined && max === undefined) return;
  checks.set(key, (v, p) => (min === undefined || pick(v, p) >= min) && (max === undefined || pick(v, p) <= max));
}

/** Variants of `p` that pass every filter except `skip`; empty when a product-level filter fails. */
function matchingVariants(p: SnapshotProduct, filters: Filters, skip?: FilterKey): SnapshotVariant[] {
  for (const [code, accepted] of filters.productAttrs) {
    if (code === skip) continue;
    const values = p.attributes.get(code);
    if (!values || ![...values].some((value) => accepted.has(value))) return [];
  }
  return p.variants.filter((v) => {
    for (const [key, check] of filters.variantChecks) {
      if (key !== skip && !check(v, p)) return false;
    }
    return true;
  });
}

// ---------- facets ----------

function buildFacets(snapshot: CatalogSnapshot, base: SnapshotProduct[], filters: Filters): Facet[] {
  const facets: Facet[] = [];

  for (const code of relevantAttributeCodes(snapshot, base)) {
    const attribute = snapshot.attributes.get(code);
    if (!attribute?.filterable) continue;

    const selected = filters.selected.get(code);
    const counts = new Map<string, number>();
    for (const p of base) {
      const variants = matchingVariants(p, filters, code);
      if (variants.length === 0) continue;
      const values =
        attribute.scope === 'product'
          ? (p.attributes.get(code) ?? new Set<string>())
          : new Set(variants.map((v) => v.options.get(code)).filter((value): value is string => !!value));
      for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    }

    const values = [...attribute.values.values()]
      .filter((value) => (counts.get(value.code) ?? 0) > 0 || selected?.has(value.code))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((value) => ({
        code: value.code,
        labelHe: value.labelHe,
        hex: value.hex,
        count: counts.get(value.code) ?? 0,
        selected: selected?.has(value.code) ?? false,
      }));

    if (values.length > 0) facets.push({ code, nameHe: attribute.nameHe, values });
  }

  return facets;
}

/** Attributes linked to the categories of the products in scope (and those categories' ancestors). */
function relevantAttributeCodes(snapshot: CatalogSnapshot, base: SnapshotProduct[]): string[] {
  const codes = new Set<string>();
  const seen = new Set<number>();
  for (const p of base) {
    if (seen.has(p.categoryId)) continue;
    seen.add(p.categoryId);
    for (const id of snapshot.categoriesById.get(p.categoryId)?.pathIds ?? []) {
      for (const code of snapshot.categoriesById.get(id)?.attributeCodes ?? []) codes.add(code);
    }
  }
  return [...codes].sort(
    (a, b) => (snapshot.attributes.get(a)?.sortOrder ?? 0) - (snapshot.attributes.get(b)?.sortOrder ?? 0),
  );
}

function buildFulfillmentFacet(base: SnapshotProduct[], filters: Filters): ProductListResponse['fulfillment'] {
  const counts = new Map<FulfillmentMode, number>();
  for (const p of base) {
    const modes = new Set(matchingVariants(p, filters, FULFILLMENT).map((v) => v.fulfillment));
    for (const mode of modes) counts.set(mode, (counts.get(mode) ?? 0) + 1);
  }
  const selected = filters.selected.get(FULFILLMENT);
  return FULFILLMENT_ORDER.filter((mode) => counts.has(mode) || selected?.has(mode)).map((mode) => ({
    mode,
    count: counts.get(mode) ?? 0,
    selected: selected?.has(mode) ?? false,
  }));
}

function rangeOf(base: SnapshotProduct[], filters: Filters, key: FilterKey, pick: VariantPick): NumericRange | null {
  let min = Infinity;
  let max = -Infinity;
  for (const p of base) {
    for (const v of matchingVariants(p, filters, key)) {
      const value = pick(v, p);
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return min === Infinity ? null : { min, max };
}

// ---------- sorting ----------

const NO_FILTERS: Filters = { productAttrs: new Map(), variantChecks: new Map(), selected: new Map() };

/**
 * Products in a listing order without filters or search (home rows, landing grids, category tiles): the same order
 * `/api/products?sort=…` gives for them.
 */
export function sortUnfiltered(
  products: SnapshotProduct[],
  sort: ProductSort,
  now: Date,
  price: Pricer,
): SnapshotProduct[] {
  return sortProducts(products, { sort }, NO_FILTERS, { now }, price);
}

function sortProducts(
  products: SnapshotProduct[],
  query: ProductListQuery,
  filters: Filters,
  context: Pick<ProductQueryContext, 'searchScores' | 'now'>,
  price: Pricer,
): SnapshotProduct[] {
  // By the price the customer sees (decision 119, Review Focus 5).
  const minPrice = new Map(
    products.map((p) => [p.id, Math.min(...matchingVariants(p, filters).map((v) => price(p, v).unitPrice))]),
  );
  const byRecommended = (a: SnapshotProduct, b: SnapshotProduct) =>
    a.sortOrder - b.sortOrder || b.createdAt.getTime() - a.createdAt.getTime() || a.id - b.id;

  const sort = query.sort ?? (context.searchScores ? 'relevance' : 'recommended');
  const compare: Record<string, (a: SnapshotProduct, b: SnapshotProduct) => number> = {
    relevance: (a, b) =>
      (context.searchScores?.get(b.id) ?? 0) - (context.searchScores?.get(a.id) ?? 0) || byRecommended(a, b),
    recommended: byRecommended,
    bestsellers: (a, b) => b.popularity - a.popularity || byRecommended(a, b),
    price_asc: (a, b) => minPrice.get(a.id)! - minPrice.get(b.id)! || byRecommended(a, b),
    price_desc: (a, b) => minPrice.get(b.id)! - minPrice.get(a.id)! || byRecommended(a, b),
    newest: (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id - b.id,
  };
  return [...products].sort(compare[sort] ?? byRecommended);
}

// ---------- cards ----------

/**
 * Listing card of `p`; price and delivery come from the `matching` variants (all of them outside a filtered list). The
 * price is the displayed (sale) price from `price` (decisions 118-119); member fields per decision 123.
 */
export function toCard(
  snapshot: CatalogSnapshot,
  p: SnapshotProduct,
  matching: SnapshotVariant[],
  now: Date,
  selectedColors: ReadonlySet<string> | undefined,
  price: Pricer,
): ProductCard {
  const shown = matching.map((v) => ({ v, sale: price(p, v) }));
  const cheapest = shown.reduce((best, x) => (x.sale.unitPrice < best.sale.unitPrice ? x : best)).sale;
  const sellable = matching.filter((v) => v.fulfillment !== 'out_of_stock');
  const fastest = (sellable.length ? sellable : matching).reduce((best, v) =>
    v.leadTimeDays < best.leadTimeDays ? v : best,
  );

  // A member pays the member price only below the sale unit price (decision 123), like the cart line.
  const memberPay = (x: (typeof shown)[number]) =>
    x.v.memberPrice !== null && x.v.memberPrice < x.sale.unitPrice ? x.v.memberPrice : x.sale.unitPrice;
  const hasMember = shown.some((x) => memberPay(x) < x.sale.unitPrice);
  // The variant a member pays least for (lowest displayed price on a tie): its price is what the member card strikes.
  const memberBest = shown.reduce((best, x) => {
    const pay = memberPay(x);
    const bestPay = memberPay(best);
    return pay < bestPay || (pay === bestPay && x.sale.unitPrice < best.sale.unitPrice) ? x : best;
  });

  const isNew = now.getTime() - p.createdAt.getTime() < NEW_PRODUCT_DAYS * 24 * 60 * 60 * 1000;
  return {
    id: p.id,
    slug: p.slug,
    modelName: p.modelName,
    nameHe: p.nameHe,
    priceFrom: cheapest.unitPrice,
    struckFrom: cheapest.struck,
    savingsFrom: cheapest.savings,
    discountPercent: cheapest.percent,
    memberPriceFrom: hasMember ? memberPay(memberBest) : null,
    memberPriceFromRegular: hasMember ? memberBest.sale.unitPrice : null,
    hasPriceRange: new Set(p.variants.map((v) => price(p, v).unitPrice)).size > 1,
    swatches: swatchesOf(snapshot, p),
    ...cardImages(p, selectedColors),
    badges: cardBadges(p.bestseller, isNew),
    fulfillment: fastest.fulfillment,
    leadTimeDays: fastest.leadTimeDays,
    isNew,
  };
}

function swatchesOf(snapshot: CatalogSnapshot, p: SnapshotProduct): Swatch[] {
  const colors = snapshot.attributes.get('color');
  if (!colors) return [];
  const codes = new Set(p.variants.map((v) => v.options.get('color')).filter((c): c is string => !!c));
  return [...codes]
    .map((code) => colors.values.get(code))
    .filter((value) => !!value)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((value) => ({ code: value.code, labelHe: value.labelHe, hex: value.hex }));
}
