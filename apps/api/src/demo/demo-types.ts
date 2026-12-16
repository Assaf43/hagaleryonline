/**
 * Shapes of the demo catalog data (decision 114, spec §4–§6). The data files (Task 2+) are typed with these; the loader
 * and the remover read them. Everything is plain data: prices are in shekels (VAT included, like the dev seed, the
 * loader converts to agorot), dates are relative to the moment of `load`, never absolute.
 */
import type { HomeSectionKind, ProductSource } from '@hg/models';
import type { Delivery, ProductSeed, SizeSeed } from '../seed/seed-data.js';

/** Delivery of a product (the dev seed's type). */
export type DemoDelivery = Delivery;

/** One size of a product (the dev seed's `SizeSeed`, dimensions in cm, prices in ₪) plus an optional member price. */
export interface DemoSize extends SizeSeed {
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

/**
 * A category / room page header the demo fills (D4): intro text and, optionally, one of the demo's content photos (a
 * banner or landing photo already stored by `load`, so no extra download). `slug` may name a dev-seed row too.
 */
export interface DemoHeader {
  table: 'room' | 'category';
  slug: string;
  introHe: string;
  /** A content photo id (`contentPhotoIds`), or none for an intro-only header. */
  photo?: string;
}

/** A header `load` wrote (D4): the row's values before and as written, so `remove` can put back exactly the first. */
export interface DemoHeaderChange {
  table: 'room' | 'category';
  id: number;
  slug: string;
  before: { introHe: string | null; headerImageId: number | null };
  after: { introHe: string | null; headerImageId: number | null };
}

/** A closed-list value the demo may need to create (e.g. `rattan`), with its Hebrew label. */
export interface DemoAttributeValue {
  attribute: string;
  code: string;
  labelHe: string;
}

/** The dev seed's `ProductSeed` without the placeholder drawing, plus rooms, care text, member prices and photos. */
export interface DemoProduct extends Omit<ProductSeed, 'image' | 'sizes'> {
  /** Every room the product belongs to (many). */
  rooms: string[];
  sizes: DemoSize[];
  careHe?: string;
  /**
   * Photo ids from the manifest, in display order. The first is the clean product photo (`<slug>-clean`, role `clean`,
   * kind CUTOUT, decision 116); the rest are room photos (role `room`, kind LIFESTYLE): `<slug>-<colour>` is linked to
   * that colour, `<slug>-1`, `<slug>-2` are product-level.
   */
  photos: string[];
  /** Marked "רב מכר" (D2: about ten products across the rooms). */
  bestseller?: true;
}

export type DemoPhotoSource = 'unsplash' | 'pexels';

/** What a product photo is for (decision 116): `clean` = the card / slot-1 photo (CUTOUT), `room` = LIFESTYLE. */
export type DemoPhotoRole = 'clean' | 'room';

/**
 * How a clean photo was found (D2 fallback order): a real `packshot`, a photo already on a `plain-background` cropped
 * square, or a room photo cropped tightly on the product (`tight-crop`).
 */
export type DemoCleanSource = 'packshot' | 'plain-background' | 'tight-crop';

/** Where a manifest photo goes: a product (optionally one colour), or a banner / the landing page by key. */
export type DemoPhotoTarget =
  | { kind: 'product'; slug: string; color?: string }
  | { kind: 'banner'; key: string; variant: 'desktop' | 'mobile' }
  | { kind: 'landing'; key: string; variant: 'desktop' | 'mobile' };

/** One manifest entry (spec §5): everything needed to credit the photo and download it. */
export interface DemoPhoto {
  /** Short English description of what the photo shows (for the preview page). */
  description?: string;
  id: string;
  target: DemoPhotoTarget;
  /** Product photos only: decides the image kind. */
  role?: DemoPhotoRole;
  /** Clean photos only. */
  cleanSource?: DemoCleanSource;
  /**
   * `pad`: the downloaded photo is not square and must not be cropped; `fetch` pads it to a square with the colour of
   * its corner. Absent = the download address already gives the final crop.
   */
  squareFit?: 'pad';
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

/** A banner video (D3 follow-up): one MP4 from Pexels, downloaded by `fetch` into `<DEMO_SOURCE_DIR>/videos/<id>.mp4`. */
export interface DemoVideo {
  id: string;
  /** Page of the video on Pexels. */
  pageUrl: string;
  author: string;
  authorUrl: string;
  licenseName: string;
  licenseUrl: string;
  /** Direct `videos.pexels.com` address of the HD (1920 × 1080) file. */
  downloadUrl: string;
  description: string;
}

/** Relative dates: days after the moment of `load`. */
export interface DemoWindow {
  startsInDays: number;
  endsInDays: number;
}

export interface DemoPromotion extends DemoWindow {
  /** Starts with `הדגמה:`. */
  nameHe: string;
  /** `sale_price` (decision 118): a sale price shown on cards and product pages, percent only, no order target. */
  kind: 'automatic' | 'coupon' | 'sale_price';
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
  /** Decision 122: the discount also applies to lines already at a sale price (a `sale_price` row is always true). */
  appliesToSalePrices?: boolean;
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
  /** Manifest photo id of the desktop image (e.g. `banner-hero`). */
  photo: string;
  /** Manifest photo id of the mobile image; none = the desktop image on every screen. */
  mobilePhoto?: string;
  /** Text on the photo (D3); none = under / beside the photo. */
  overlay?: 'none' | 'light' | 'dark';
  /** Id of a `DemoVideo` that plays over the photo (the photo is its poster). */
  video?: string;
}

/** One home section: its kind, optional title, and settings with demo references by key / slug, not by id. */
export type DemoHomeSection =
  | { kind: 'hero' | 'banner_pair'; titleHe?: string; bannerKeys: string[] }
  | { kind: 'trust' | 'rooms' | 'room_cards' | 'newsletter'; titleHe?: string }
  | { kind: 'categories'; titleHe?: string; categorySlugs: string[] }
  | { kind: 'category_strip'; titleHe?: string; categorySlugs: string[]; newTile: boolean; saleTile: boolean }
  | {
      kind: 'products';
      titleHe?: string;
      count: 4 | 8 | 12;
      layout?: 'grid' | 'row';
      source: DemoProductSource;
    };

/** `ProductSource` with the references as slugs / promotion names, resolved to ids at load time. */
export type DemoProductSource =
  | { kind: 'bestsellers' | 'newest' | 'sale' }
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
  /** Manifest photo id of the landing image. */
  photo: string;
  /** Manifest photo id of the mobile image; none = the desktop image on every screen. */
  mobilePhoto?: string;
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
  /** Base structure created on a database without the dev seed (spec §6 "fresh database"): attributes (with values). */
  attributes: number[];
  searchSynonyms: number[];
  shippingRates: number[];
  rooms: number[];
  categories: number[];
  attributeValues: number[];
  products: number[];
  contentImages: number[];
  banners: number[];
  promotions: number[];
  landingPages: number[];
  /**
   * Storage file keys written (public copies and private originals; an original's key starts with `originals/`), so
   * `remove` deletes exactly these files.
   */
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

/** A category whose `sortOrder` `load` changed. */
export interface DemoMovedCategory {
  slug: string;
  from: number;
  to: number;
}

/** Written to `DEMO_SOURCE_DIR` by `load`. */
export interface DemoState {
  version: 1;
  /** `<current_database()>:<finished_at of the oldest _prisma_migrations row, ISO>` (`databaseFingerprint`). */
  databaseId: string;
  /** When the database part committed (ISO); a demo row with a later `updatedAt` was edited after the load. */
  loadedAt: string;
  created: DemoCreatedIds;
  previousHome: DemoPreviousHomeSection[];
  /**
   * Top-level categories whose `sortOrder` `load` changed (the seed accessories moved behind the demo categories):
   * `from` before, `to` as written. `remove` restores `from` only while the row still has `to`. Absent in older files.
   */
  movedCategories?: DemoMovedCategory[];
  /** Dev-seed living-room products whose placeholder photos were replaced (slug list). */
  replacedPlaceholderSlugs: string[];
  /**
   * Dev-seed products `load` marked bestseller (only those that were not already; `remove` clears exactly these while
   * they are still marked). Absent in older files.
   */
  markedBestsellerSlugs?: string[];
  /** Category / room headers `load` wrote (D4). Absent in older files. */
  headers?: DemoHeaderChange[];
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

/** The whole demo catalog (`data/index.ts`). */
export interface DemoData {
  rooms: DemoRoom[];
  categories: DemoCategory[];
  /** Closed-list values the demo creates when missing (never deleted when the owner already had them). */
  newAttributeValues: DemoAttributeValue[];
  products: DemoProduct[];
  /** Dev-seed product slug → extra demo rooms it is linked to. */
  crossLinks: Record<string, string[]>;
  /** Dev-seed product slug → product-level photo ids (replacing the placeholder drawing). */
  seedPhotos: Record<string, string[]>;
  /** Dev-seed product slugs `load` marks bestseller. */
  seedBestsellers: string[];
  promotions: DemoPromotion[];
  banners: DemoBanner[];
  /** Banner videos (D3 follow-up). */
  videos: DemoVideo[];
  home: DemoHome;
  landing: DemoLanding;
  /** Category / room page headers (D4). */
  headers: DemoHeader[];
}
