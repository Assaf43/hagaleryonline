/**
 * Catalog management in the admin (Phase 2b), shared by the API and the admin app.
 * Money is in agorot (VAT included); the admin shows and accepts shekels. Dimensions in cm.
 */
import type { Dimensions, FulfillmentMode } from './catalog.js';
import type { AdminContentImage } from './content.js';

// ---------- Structure: categories, rooms, closed value lists, synonyms ----------

export interface AdminCategory {
  id: number;
  slug: string;
  nameHe: string;
  parentId: number | null;
  sortOrder: number;
  active: boolean;
  /** Attributes this category filters by and offers as variant options, in order. */
  attributeCodes: string[];
  /** Page header (D4): intro text shown under the title, null = none. */
  introHe: string | null;
  /** Page header photo (D4, a content image), null = none. */
  headerImage: AdminContentImage | null;
  productCount: number;
}

export interface AdminCategoryInput {
  slug: string;
  nameHe: string;
  parentId: number | null;
  sortOrder: number;
  active: boolean;
  attributeCodes: string[];
  introHe: string | null;
  /** A content image id (upload with POST /api/admin/catalog/header-images), null = none. */
  headerImageId: number | null;
}

export interface AdminRoom {
  id: number;
  slug: string;
  nameHe: string;
  sortOrder: number;
  active: boolean;
  /** Page header (D4): intro text shown under the title, null = none. */
  introHe: string | null;
  /** Page header photo (D4, a content image), null = none. */
  headerImage: AdminContentImage | null;
  productCount: number;
}

export type AdminRoomInput = Omit<AdminRoom, 'id' | 'productCount' | 'headerImage'> & { headerImageId: number | null };

export type AttributeScope = 'product' | 'variant';

export interface AdminAttributeValue {
  id: number;
  code: string;
  labelHe: string;
  swatchHex: string | null;
  sortOrder: number;
  /** Products, variants and photos that use this value; a used value cannot be deleted. */
  usageCount: number;
}

export type AdminAttributeValueInput = Omit<AdminAttributeValue, 'id' | 'usageCount'>;

export interface AdminAttribute {
  id: number;
  code: string;
  nameHe: string;
  /** Chosen once per product (style) or per variant (color, fabric). Fixed after creation. */
  scope: AttributeScope;
  filterable: boolean;
  sortOrder: number;
  values: AdminAttributeValue[];
}

export type AdminAttributeInput = Omit<AdminAttribute, 'id' | 'values'>;

export interface AdminSynonym {
  id: number;
  terms: string[];
}

/** GET /api/admin/catalog/structure */
export interface CatalogStructure {
  categories: AdminCategory[];
  rooms: AdminRoom[];
  attributes: AdminAttribute[];
  synonyms: AdminSynonym[];
}

// ---------- Products ----------

export type ProductStatusFilter = 'all' | 'active' | 'hidden';

export interface AdminProductRow {
  id: number;
  slug: string;
  modelName: string;
  nameHe: string;
  categoryId: number;
  active: boolean;
  variantCount: number;
  /** Lowest price of the active variants, agorot. */
  priceFrom: number | null;
  totalStock: number;
  updatedAt: string;
  /** First photo, smallest size. */
  thumbnailUrl: string | null;
  /** Has a clean product photo (CUTOUT); without one the product is not shown on the site (decision 116). */
  cleanPhoto: boolean;
  /** Has a room photo (LIFESTYLE); without one the admin only warns (decision 116). */
  roomPhoto: boolean;
}

/** Product list filter by photos (decision 116): `no_clean` = hidden for a missing clean photo, `no_room` = warning. */
export type ProductPhotoFilter = 'all' | 'no_clean' | 'no_room';

/** GET /api/admin/catalog/products?q=&categoryId=&status=&page= */
export interface AdminProductPage {
  items: AdminProductRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminVariant extends Dimensions {
  /** Missing for a variant that is not saved yet. */
  id?: number;
  sku: string;
  price: number;
  compareAtPrice: number | null;
  /** Club member price in agorot, lower than `price`; null = none. */
  memberPrice: number | null;
  stock: number;
  fulfillment: FulfillmentMode;
  leadTimeDays: number;
  productionDays: number | null;
  /** YYYY-MM-DD */
  expectedAt: string | null;
  active: boolean;
  /** Variant attribute code → value code, e.g. { color: 'beige', fabric: 'boucle' }. */
  options: Record<string, string>;
}

export interface AdminProductInput {
  slug: string;
  /** English, unique (decision 46). Stored upper-case. */
  modelName: string;
  nameHe: string;
  /** Sanitized HTML: paragraphs, headings, bold, italic, lists and links only. */
  descriptionHe: string;
  categoryId: number;
  roomIds: number[];
  /** Product attribute code → value codes, e.g. { style: ['modern'] }. */
  attributes: Record<string, string[]>;
  countryOfOrigin: string | null;
  warrantyMonths: number | null;
  careHe: string | null;
  requiresAssembly: boolean;
  active: boolean;
  sortOrder: number;
  /** "רב מכר" tag on the card. Absent = unchanged (an empty Excel cell). */
  bestseller?: boolean;
  variants: AdminVariant[];
  /**
   * Manual "goes with" / "similar" picks (decision 67): product ids in display order. Stored both
   * ways. Absent = leave the links unchanged (the Excel import never sends them).
   */
  relations?: { goesWith: number[]; similar: number[] };
  /** Fill each row with automatic results after the manual picks. Absent = unchanged. */
  goesWithAutofill?: boolean;
  similarAutofill?: boolean;
  /** The updatedAt the editor started from; a newer save by someone else is a conflict. */
  expectedUpdatedAt?: string;
}

/** A manually picked related product, as the admin form lists it (hidden ones included). */
export interface RelatedPick {
  id: number;
  modelName: string;
  nameHe: string;
  active: boolean;
  thumbnailUrl: string | null;
}

export interface AdminProduct extends Omit<
  AdminProductInput,
  'expectedUpdatedAt' | 'relations' | 'goesWithAutofill' | 'similarAutofill' | 'bestseller'
> {
  id: number;
  bestseller: boolean;
  relations: { goesWith: RelatedPick[]; similar: RelatedPick[] };
  goesWithAutofill: boolean;
  similarAutofill: boolean;
  /** Managed with the image endpoints, not with the product save. */
  images: AdminImage[];
  createdAt: string;
  updatedAt: string;
}

// ---------- Images (Phase 2d, ADM-04, decision 62) ----------

export type ImageKindCode = 'cutout' | 'lifestyle';

export const IMAGE_KIND_LABELS_HE: Record<ImageKindCode, string> = {
  cutout: 'תמונת מוצר נקייה',
  lifestyle: 'תמונה בחדר',
};

/** Photo uploads: JPG, PNG or WebP up to 15MB, at least 600px on the long side. */
export const IMAGE_UPLOAD = {
  maxBytes: 15 * 1024 * 1024,
  types: ['image/jpeg', 'image/png', 'image/webp'],
  minLongSide: 600,
  maxPerProduct: 40,
} as const;

export interface AdminImage {
  id: number;
  /** Default size, for previews. */
  url: string;
  /** Smallest size, for thumbnails. */
  thumbUrl: string;
  /** A value code of the `color` attribute; null = every color. */
  colorCode: string | null;
  altHe: string;
  kind: ImageKindCode;
  width: number | null;
  height: number | null;
}

/** PATCH /api/admin/catalog/products/:id/images/:imageId (also the optional fields of an upload). */
export interface AdminImageInput {
  colorCode: string | null;
  altHe: string;
  kind: ImageKindCode;
}

/** Why an upload was refused (`field: 'file'`, `value` is one of these). */
export type ImageUploadProblem = 'type' | 'too_large' | 'too_small' | 'too_many' | 'unreadable';

// ---------- Errors ----------

/**
 * Error codes of the catalog endpoints. `field` names what is wrong (e.g. "sku", "variants.3.price"),
 * `value` the offending value where it helps (a duplicate SKU).
 */
export type CatalogErrorCode =
  /** Someone else saved this product after it was opened. */
  | 'conflict'
  | 'duplicate'
  | 'invalid'
  /** A variant's member price is not lower than its price (`field` = `variants.<i>.memberPrice`). */
  | 'member_price_not_lower'
  /** A value or category still in use cannot be removed. */
  | 'in_use'
  /** Cannot show the product on the site yet: `reasons` lists what is missing. */
  | 'incomplete'
  | 'not_found';

/** Why a product cannot be shown yet: no active variant, no photo, or its category is hidden. */
/** `no_clean_photo`: photos exist but none is a clean product photo (CUTOUT, decision 116). */
export type ActivationProblem = 'no_variants' | 'no_images' | 'no_clean_photo' | 'category_hidden';

/** Hebrew names of the fulfillment modes, used by the admin and the Excel template. */
export const FULFILLMENT_LABELS_HE: Record<FulfillmentMode, string> = {
  in_stock: 'במלאי',
  pre_order: 'בהזמנה מוקדמת',
  made_to_order: 'בייצור לפי הזמנה',
  out_of_stock: 'אזל',
};

// ---------- Excel import and export (Phase 2c, ADM-09) ----------

export type ImportIssueCode =
  /** The file is not an .xlsx this system made, or has no products sheet. */
  | 'bad_file'
  | 'missing_column'
  | 'no_rows'
  | 'too_many_rows'
  | 'required'
  | 'number'
  | 'date'
  | 'yes_no'
  | 'not_in_list'
  /** Rows of the same model disagree on a product-level column (e.g. two categories). */
  | 'mixed_values'
  /** The SKU appears twice in the file. */
  | 'duplicate_sku'
  /** The SKU belongs to another model. */
  | 'sku_taken'
  /** Refused when saving: `catalogCode` says why (same codes as the product form). */
  | 'rejected';

export interface ImportIssue {
  /** Excel row number, as the user sees it. Null for problems with the whole file. */
  row: number | null;
  /** Column header, as in the file. */
  column: string | null;
  code: ImportIssueCode;
  value?: string;
  catalogCode?: CatalogErrorCode;
  /** With `catalogCode: 'incomplete'`: what the product still needs before it can be shown. */
  reasons?: ActivationProblem[];
}

export interface ImportSummary {
  rows: number;
  productsCreated: number;
  productsUpdated: number;
  productsUnchanged: number;
  variantsCreated: number;
  variantsUpdated: number;
  priceChanges: number;
}

/** POST /api/admin/catalog/excel/check and /import. Nothing is saved unless `applied`. */
export interface ImportReport {
  applied: boolean;
  errors: ImportIssue[];
  summary: ImportSummary;
}
