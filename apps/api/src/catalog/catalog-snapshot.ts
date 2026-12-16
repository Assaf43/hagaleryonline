import type { FulfillmentMode, ImageRef, ListingHeaderView } from '@hg/models';

/**
 * Read model of the whole active catalog, loaded once and cached (CatalogRepository).
 * Filtering, facets and sorting run on it in memory (product-query.ts): with a catalog of
 * hundreds to a few thousand products this is fast, simple and exact (disjunctive facets).
 * If the catalog grows far beyond that, move the query to SQL or a search engine behind the same service.
 */
export interface CatalogSnapshot {
  products: SnapshotProduct[];
  categories: Map<string, SnapshotCategory>;
  categoriesById: Map<number, SnapshotCategory>;
  attributes: Map<string, SnapshotAttribute>;
  rooms: Map<string, SnapshotRoom>;
}

export interface SnapshotRoom {
  id: number;
  slug: string;
  nameHe: string;
  sortOrder: number;
  /** Page header set in the admin (D4); missing / null = none. */
  header?: ListingHeaderView | null;
}

export interface SnapshotCategory {
  id: number;
  slug: string;
  nameHe: string;
  parentId: number | null;
  sortOrder: number;
  /** This category and every category below it. */
  descendantIds: Set<number>;
  /** This category and every category above it, root first. */
  pathIds: number[];
  /** Attribute codes linked to this category (not inherited). */
  attributeCodes: string[];
  /** Page header set in the admin (D4, never inherited); missing / null = none. */
  header?: ListingHeaderView | null;
}

export interface SnapshotAttribute {
  code: string;
  nameHe: string;
  scope: 'product' | 'variant';
  filterable: boolean;
  sortOrder: number;
  values: Map<string, { code: string; labelHe: string; hex: string | null; sortOrder: number }>;
}

export interface SnapshotVariant {
  id: number;
  sku: string;
  price: number;
  compareAtPrice: number | null;
  memberPrice: number | null;
  fulfillment: FulfillmentMode;
  leadTimeDays: number;
  sortOrder: number;
  widthCm: number;
  depthCm: number;
  /** attribute code → value code (one value per variant attribute). */
  options: Map<string, string>;
}

export interface SnapshotProduct {
  id: number;
  slug: string;
  modelName: string;
  nameHe: string;
  categoryId: number;
  roomSlugs: Set<string>;
  sortOrder: number;
  popularity: number;
  createdAt: Date;
  updatedAt: Date;
  /** Fill the related rows with automatic results after the manual picks (decision 67). */
  goesWithAutofill: boolean;
  similarAutofill: boolean;
  /**
   * This product's manual related picks, ids in `position` order. They may name products that are
   * not in the snapshot (hidden): skip those when showing the row.
   */
  picks: { goesWith: number[]; similar: number[] };
  /** Product-level attribute code → value codes. */
  attributes: Map<string, Set<string>>;
  /** Active variants only; products without any are left out of the snapshot. */
  variants: SnapshotVariant[];
  /** "רב מכר" tag (spec §6.4). */
  bestseller: boolean;
  /** First clean product photo (CUTOUT); products without one are left out of the snapshot (decision 116). */
  image: ImageRef;
  /** Color of `image`, null when it is a photo of every color. */
  imageColor: string | null;
  /** Color value code → first clean photo linked to that color (image order). */
  colorImages: Map<string, ImageRef>;
  /** First room photo (LIFESTYLE) of every color, for the card's mouse-over (decision 115). */
  roomImage: ImageRef | null;
  /** Color value code → first room photo linked to that color. */
  colorRoomImages: Map<string, ImageRef>;
  /** First room photo of any color (for a card that stands for every color). */
  anyRoomImage: ImageRef | null;
}
