/**
 * Shapes of the demo catalog data (decision 114, spec §4–§6). The data files (Task 2+) are typed with these; the loader
 * and the remover read them. Everything is plain data: prices are in shekels (VAT included, like the dev seed, the
 * loader converts to agorot), dates are relative to the moment of `load`, never absolute.
 */
import type { HomeSectionKind, ProductSource } from '@hg/models';

/** Mirrors `Delivery` in `prisma/seed-data.ts` (the seed lives outside `src`, so it is not imported). */
export type DemoDelivery =
  | { mode: 'in_stock'; leadDays: number; stock: number }
  | { mode: 'pre_order'; leadDays: number; expectedInDays: number }
  | { mode: 'made_to_order'; leadDays: number; productionDays: number }
  | { mode: 'out_of_stock'; leadDays: number };

/** One size of a product (mirrors `SizeSeed`); dimensions in cm. */
export interface DemoSize {
  width: number;
  depth: number;
  height: number;
  weight?: number;
  seatHeight?: number;
  seatDepth?: number;
  chaiseWidth?: number;
  chaiseDepth?: number;
  /** ₪, VAT included. */
  price: number;
  compareAt?: number;
  /** ₪, below `price` (the DB CHECK), shown to signed-in members. */
  memberPrice?: number;
}

export interface DemoRoom {
  slug: string;
  nameHe: string;
  /** Menu order; the living room stays first. */
  sortOrder: number;
}

export interface DemoCategory {
  slug: string;
  nameHe: string;
  /** Attribute codes that filter this category (closed lists), e.g. `color`, `material`. */
  attributes: string[];
  /** Room slugs the category is shown under. */
  rooms: string[];
}

/** A closed-list value the demo may need to create (e.g. `rattan`), with its Hebrew label. */
export interface DemoAttributeValue {
  attribute: string;
  code: string;
  labelHe: string;
}

/** Same shape as `ProductSeed`, minus the placeholder drawing, plus rooms and photos. */
export interface DemoProduct {
  modelName: string;
  slug: string;
  nameHe: string;
  descriptionHe: string;
  category: string;
  /** Every room the product belongs to (many). */
  rooms: string[];
  /** Attribute code → value codes (closed lists). */
  attributes: Record<string, string[]>;
  colors: string[];
  fabrics?: string[];
  sides?: string[];
  sizes: DemoSize[];
  delivery: DemoDelivery;
  createdDaysAgo: number;
  popularity: number;
  countryOfOrigin?: string;
  warrantyMonths?: number;
  requiresAssembly?: boolean;
  careHe?: string;
  /** Photo ids from the manifest, in display order; the first is the main photo. */
  photos: string[];
}

export type DemoPhotoSource = 'unsplash' | 'pexels';

/** Where a manifest photo goes: a product (optionally one colour), or a banner / the landing page by key. */
export type DemoPhotoTarget =
  | { kind: 'product'; slug: string; color?: string }
  | { kind: 'banner'; key: string; variant: 'desktop' | 'mobile' }
  | { kind: 'landing'; key: string; variant: 'desktop' | 'mobile' };

/** One manifest entry (spec §5): everything needed to credit the photo and download it. */
export interface DemoPhoto {
  id: string;
  target: DemoPhotoTarget;
  /** Page of the photo on the source site. */
  pageUrl: string;
  author: string;
  authorUrl: string;
  source: DemoPhotoSource;
  licenseName: string;
  licenseUrl: string;
  /** Direct download address (the loader reads the file from the source folder, `fetch` downloads it). */
  downloadUrl: string;
  width: number;
  height: number;
}

/** Relative dates: days after the moment of `load`. */
export interface DemoWindow {
  startsInDays: number;
  endsInDays: number;
}

export interface DemoPromotion extends DemoWindow {
  /** Starts with `הדגמה:`. */
  nameHe: string;
  kind: 'automatic' | 'coupon';
  /** Coupons only, upper case. */
  code?: string;
  discountType: 'percent' | 'fixed';
  /** Percent 1–100, or ₪ for a fixed discount. */
  value: number;
  target: 'order' | 'categories' | 'products';
  /** Category slugs / product slugs by target. */
  targetSlugs: string[];
  /** ₪ on the subtotal of the eligible lines. */
  minSubtotal: number;
  usageLimit?: number;
  appliesToMemberPrices: boolean;
}

export interface DemoBanner {
  /** Key the photo manifest and the home sections use. */
  key: string;
  /** Internal name, starts with `הדגמה:`. */
  nameHe: string;
  headlineHe: string;
  sublineHe?: string;
  ctaLabelHe?: string;
  linkUrl: string;
  altHe: string;
}

/** One home section: its kind, optional title, and settings with demo references by key / slug, not by id. */
export type DemoHomeSection =
  | { kind: 'hero' | 'banner_pair'; titleHe?: string; bannerKeys: string[] }
  | { kind: 'trust' | 'rooms'; titleHe?: string }
  | { kind: 'categories'; titleHe?: string; categorySlugs: string[] }
  | {
      kind: 'products';
      titleHe?: string;
      count: 4 | 8 | 12;
      source: DemoProductSource;
    };

/** `ProductSource` with the references as slugs / promotion names, resolved to ids at load time. */
export type DemoProductSource =
  | { kind: 'bestsellers' | 'newest' }
  | { kind: 'category' | 'room'; slug: string }
  | { kind: 'promotion'; promotionName: string }
  | { kind: 'manual'; productSlugs: string[] };

export interface DemoHome {
  sections: DemoHomeSection[];
}

export interface DemoLanding {
  slug: string;
  titleHe: string;
  sublineHe?: string;
  introHtml: string;
  outroHtml?: string;
  altHe: string;
  /** Key of the landing photo in the manifest. */
  imageKey: string;
  source: DemoProductSource;
  status: 'draft' | 'published';
  startsInDays: number;
  endsInDays: number;
  endedLinkUrl: string;
  metaDescriptionHe?: string;
  noindex: boolean;
}

/** Ids a run created, per table, so `remove` is exact. */
export interface DemoCreatedIds {
  rooms: number[];
  categories: number[];
  attributeValues: number[];
  products: number[];
  contentImages: number[];
  banners: number[];
  promotions: number[];
  landingPages: number[];
  /** Storage keys written (public and private), so `remove` deletes exactly these files. */
  storageKeys: string[];
}

/** Home section rows as they were before `load` (restored by `remove`; without the state, the default rows). */
export interface DemoPreviousHomeSection {
  sortOrder: number;
  kind: HomeSectionKind;
  titleHe: string | null;
  visible: boolean;
  config: unknown;
}

/** Written to `DEMO_SOURCE_DIR` by `load`. */
export interface DemoState {
  version: 1;
  /** `current_database()` plus a fingerprint (first row of `system_marks` or the database creation time). */
  databaseId: string;
  loadedAt: string;
  created: DemoCreatedIds;
  previousHome: DemoPreviousHomeSection[];
  /** Dev-seed living-room products whose placeholder photos were replaced (slug list). */
  replacedPlaceholderSlugs: string[];
}

export type { ProductSource };

export const DEMO_SUBCOMMANDS = ['fetch', 'load', 'status', 'remove', 'preview'] as const;
export type DemoSubcommand = (typeof DEMO_SUBCOMMANDS)[number];

export interface DemoFlags {
  /** `load`: run `remove` first. */
  replace: boolean;
  /** `remove`: delete the orders that used demo data instead of refusing. */
  deleteDemoOrders: boolean;
}
