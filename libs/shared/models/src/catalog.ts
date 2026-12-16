/**
 * Catalog API contracts, shared by the API, the storefront and the admin.
 *
 * Money is in agorot (integer, VAT included) — format with `/ 100` on display.
 * Dimensions are numbers in cm.
 */

export type FulfillmentMode = 'in_stock' | 'pre_order' | 'made_to_order' | 'out_of_stock';

export type ProductSort = 'recommended' | 'bestsellers' | 'price_asc' | 'price_desc' | 'newest';

export const PRODUCT_SORTS: readonly ProductSort[] = [
  'recommended',
  'bestsellers',
  'price_asc',
  'price_desc',
  'newest',
];

export interface ImageRef {
  /** Default size (WebP), or a static placeholder in dev data. */
  url: string;
  altHe: string;
  /** Uploaded photos only: `srcset` values for WebP and AVIF, and the size of the largest copy. */
  srcset?: string;
  avifSrcset?: string;
  width?: number;
  height?: number;
  /** Product page photos only: true on a clean product photo (CUTOUT), so the gallery can lead with it (D3). */
  clean?: true;
}

// ---------- Navigation ----------

/** GET /api/categories */
export interface CategoryNode {
  slug: string;
  nameHe: string;
  children: CategoryNode[];
}

/** GET /api/rooms — only rooms and categories that have active products (decision 44). */
export interface RoomMenuItem {
  slug: string;
  nameHe: string;
  categories: { slug: string; nameHe: string }[];
  /** The room's header photo (D4), for the promo tile in its mega-menu; null when the admin set none. */
  image: ImageRef | null;
}

/** Longest intro text of a category or room header (D4), in characters. */
export const LISTING_INTRO_MAX = 300;

/**
 * Header of a category or room page (D4, spec §6.7): the admin's intro text and decorative header photo. Null on the
 * response when neither is set, so the page keeps its compact header.
 */
export interface ListingHeaderView {
  introHe: string | null;
  image: ImageRef | null;
}

/** One width chip (D4): `minWidth` null = "up to", `maxWidth` null = "and up"; bounds in cm, inclusive. */
export interface WidthBucket {
  minWidth: number | null;
  maxWidth: number | null;
  count: number;
}

// ---------- Product list ----------

/** Query of GET /api/products. Every filter is optional; attribute filters are `attr.<code>=v1,v2`. */
export interface ProductListQuery {
  category?: string;
  room?: string;
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  minWidth?: number;
  maxWidth?: number;
  minDepth?: number;
  maxDepth?: number;
  fulfillment?: FulfillmentMode[];
  attributes?: Record<string, string[]>;
  /** `/sale` (D3): only variants with a displayed discount (compare-at or a live sale price). */
  onSale?: boolean;
  sort?: ProductSort;
  page?: number;
  pageSize?: number;
}

export interface Swatch {
  code: string;
  labelHe: string;
  hex: string | null;
}

export interface ProductCard {
  id: number;
  slug: string;
  modelName: string;
  nameHe: string;
  /**
   * Lowest displayed price among the variants that match the filters: the sale unit price (`SalePrice.unitPrice`,
   * decisions 118-119), which is the regular price when no sale applies. The cart charges exactly this (spec §6.1).
   */
  priceFrom: number;
  /** The price struck next to `priceFrom` (`SalePrice.struck` of that same variant): compare-at or, under a sale, the regular price. */
  struckFrom: number | null;
  /** `struckFrom − priceFrom`; null when nothing is struck. */
  savingsFrom: number | null;
  /** Whole percent off `struckFrom`; null when nothing is struck. */
  discountPercent: number | null;
  /**
   * Lowest price a member pays over the variants on the card — per variant the member price when it is below that
   * variant's sale unit price, else the sale unit price (decision 123); null when no variant's member price is below its
   * sale unit price.
   */
  memberPriceFrom: number | null;
  /**
   * Displayed (sale) unit price of the variant that gives `memberPriceFrom` (lowest such price on a tie); null when
   * `memberPriceFrom` is null. A member's card strikes this value, only when it is above the member price.
   */
  memberPriceFromRegular: number | null;
  /** True when variants differ in displayed price ("החל מ"). */
  hasPriceRange: boolean;
  swatches: Swatch[];
  /**
   * The clean product photo (CUTOUT, decision 116): of the first selected colour that has its own, else the product's
   * first. Never null for a product the site shows; the type keeps null for old cached payloads.
   */
  image: ImageRef | null;
  /** Room photo (LIFESTYLE) shown on mouse-over (decision 115): of the colour that gave `image`, else the product's. */
  hoverImage: ImageRef | null;
  /** Merchandising tags in display order; the card shows the first (spec §6.4). */
  badges: ProductBadge[];
  /** Fastest delivery among matching variants. */
  fulfillment: FulfillmentMode;
  leadTimeDays: number;
  isNew: boolean;
}

/** "רב מכר" (admin checkbox `Product.bestseller`) and "חדש" (`isNew`). */
export type ProductBadge = 'bestseller' | 'new';

/** GET /api/products/:slug/related (PRD-12): manual picks first, then automatic results, up to 8 each. */
export interface RelatedProducts {
  goesWith: ProductCard[];
  similar: ProductCard[];
}

export interface FacetValue {
  code: string;
  labelHe: string;
  hex: string | null;
  count: number;
  selected: boolean;
}

/** One filter group. Counts follow the other active filters, not this one (CAT-05). */
export interface Facet {
  code: string;
  nameHe: string;
  values: FacetValue[];
}

export interface NumericRange {
  min: number;
  max: number;
}

export interface ProductListResponse {
  items: ProductCard[];
  total: number;
  page: number;
  pageSize: number;
  facets: Facet[];
  fulfillment: { mode: FulfillmentMode; count: number; selected: boolean }[];
  /** Bounds for the range sliders (CAT-04); null when nothing matches. */
  ranges: { price: NumericRange | null; width: NumericRange | null; depth: NumericRange | null };
  /** Category / room pages only (D4): the header set in the admin; null elsewhere or when nothing is set. */
  header: ListingHeaderView | null;
  /** Category / room pages only (D4): quick width ranges with counts; empty when fewer than two have products. */
  widthBuckets: WidthBucket[];
}

// ---------- Product page ----------

export interface Dimensions {
  widthCm: number;
  depthCm: number;
  heightCm: number;
  weightKg: number | null;
  seatHeightCm: number | null;
  seatDepthCm: number | null;
  chaiseWidthCm: number | null;
  chaiseDepthCm: number | null;
}

/**
 * A variant's price under the live sale rules (decisions 118-119, spec §6.1), computed by the server with one helper
 * (`promotions/sale-price.ts`) for the catalog, the cart and checkout. Agorot.
 */
export interface SalePrice {
  /** The price charged before member prices and coupons. */
  unitPrice: number;
  /** The price shown struck through; null when nothing is struck. */
  struck: number | null;
  savings: number | null;
  /** Whole percent off `struck`. */
  percent: number | null;
  /** The `sale_price` promotion that gives `unitPrice`; null when none applies. */
  salePromotionId: number | null;
}

export interface VariantDetail {
  /** The id the cart API takes (`POST /api/cart/items`). */
  id: number;
  sku: string;
  /** Regular price; the price shown and charged is `salePrice.unitPrice`. */
  price: number;
  compareAtPrice: number | null;
  /** The live sale price of this variant (decisions 118-119); `unitPrice` = `price` when no sale applies. */
  salePrice: SalePrice;
  /** Club member price in agorot, lower than `price`; null = none. A member pays it only below `salePrice.unitPrice`. */
  memberPrice: number | null;
  inStock: boolean;
  fulfillment: FulfillmentMode;
  leadTimeDays: number;
  productionDays: number | null;
  /** ISO date (YYYY-MM-DD), for pre-order. */
  expectedAt: string | null;
  dimensions: Dimensions;
  /** attribute code → value code, e.g. { color: 'beige', 'chaise-side': 'right' } */
  options: Record<string, string>;
  images: ImageRef[];
}

/** A variant selector on the product page (PRD-04): color, fabric, chaise side... */
export interface OptionAxis {
  code: string;
  nameHe: string;
  values: { code: string; labelHe: string; hex: string | null }[];
}

/** GET /api/products/:slug */
export interface ProductDetail {
  id: number;
  slug: string;
  modelName: string;
  nameHe: string;
  descriptionHe: string;
  breadcrumbs: { slug: string; nameHe: string }[];
  rooms: { slug: string; nameHe: string }[];
  /** Product-level attributes (style, structure...) as display rows. */
  specs: { code: string; nameHe: string; valuesHe: string[] }[];
  countryOfOrigin: string | null;
  warrantyMonths: number | null;
  careHe: string | null;
  requiresAssembly: boolean;
  images: ImageRef[];
  optionAxes: OptionAxis[];
  variants: VariantDetail[];
}

// ---------- Search ----------

/** GET /api/search/suggest?q= (SRC-01) */
export interface SearchSuggestions {
  products: { slug: string; modelName: string; nameHe: string; priceFrom: number; image: ImageRef | null }[];
  categories: { slug: string; nameHe: string }[];
}

// ---------- SEO ----------

/** GET /api/seo/sitemap (NFR-06): what the storefront's sitemap.xml lists — shown items only. */
export interface SitemapData {
  /** `updatedAt` is an ISO date-time. */
  products: { slug: string; updatedAt: string }[];
  /** Categories with at least one shown product, counting their sub-categories. */
  categories: { slug: string }[];
  /** Rooms with at least one shown product. */
  rooms: { slug: string }[];
  /** Published info pages that are not noindex (Phase 8 §9), served at /info/:slug. */
  infoPages: { slug: string; updatedAt: string }[];
  /** Landing pages live now (published, inside their dates) and not noindex (Phase 8 §4.7), at /collection/:slug. */
  landingPages: { slug: string; updatedAt: string }[];
}
