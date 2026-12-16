import { Injectable } from '@nestjs/common';
import type { Dimensions, FulfillmentMode, ImageRef, ListingHeaderView, OptionAxis, ProductDetail } from '@hg/models';
import {
  AttributeScope,
  FulfillmentMode as DbFulfillment,
  Prisma,
  RelationKind,
  type ContentImage,
} from '../generated/prisma/client.js';
import { contentImageRef } from '../content/content-image-ref.js';
import { toImageRef as imageRef } from '../media/image-urls.js';
import { StorageProvider } from '../media/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { salePrice, type SaleRule } from '../promotions/sale-price.js';
import { productPhotos } from './card-images.js';
import type { CatalogSnapshot, SnapshotAttribute, SnapshotCategory, SnapshotProduct } from './catalog-snapshot.js';
import { insertSizeAxis, SIZE_AXIS, sizeAxis } from './size-axis.js';

/** Database enum → API fulfillment code. */
export const FULFILLMENT: Record<DbFulfillment, FulfillmentMode> = {
  IN_STOCK: 'in_stock',
  PRE_ORDER: 'pre_order',
  MADE_TO_ORDER: 'made_to_order',
  OUT_OF_STOCK: 'out_of_stock',
};

/** The admin orders the photos; the first one is the product's main photo (decision 62). */
const imageOrder: Prisma.ImageOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }];

/** The card photos of a product (decisions 115-116), from its photos in image order. */
function photosOf(
  storage: StorageProvider,
  images: Array<Parameters<typeof imageRef>[1] & { colorValue: { code: string } | null }>,
) {
  return productPhotos(
    images.map((i) => ({ kind: i.kind, colorCode: i.colorValue?.code ?? null, ref: imageRef(storage, i) })),
  );
}

@Injectable()
export class CatalogRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageProvider,
  ) {}

  /** The whole active catalog as an in-memory read model. */
  async loadSnapshot(): Promise<CatalogSnapshot> {
    const [categories, attributes, rooms, products] = await Promise.all([
      this.prisma.category.findMany({
        where: { active: true },
        include: {
          attributes: { orderBy: { sortOrder: 'asc' }, include: { attribute: true } },
          headerImage: true,
        },
      }),
      this.prisma.attribute.findMany({ include: { values: true } }),
      this.prisma.room.findMany({ where: { active: true }, include: { headerImage: true } }),
      this.prisma.product.findMany({
        where: { active: true, category: { active: true } },
        include: {
          rooms: { include: { room: true } },
          attributeValues: { include: { attributeValue: { include: { attribute: true } } } },
          variants: {
            where: { active: true },
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            include: { attributeValues: { include: { attributeValue: { include: { attribute: true } } } } },
          },
          images: { orderBy: imageOrder, include: { colorValue: { select: { code: true } } } },
          relations: { orderBy: [{ position: 'asc' }, { relatedId: 'asc' }], select: { relatedId: true, kind: true } },
        },
      }),
    ]);

    const categoriesById = buildCategoryTree(categories);
    for (const c of categories) {
      const category = categoriesById.get(c.id);
      if (category) category.header = listingHeader(this.storage, c.introHe, c.headerImage);
    }
    const snapshotAttributes = new Map<string, SnapshotAttribute>(
      attributes.map((a) => [
        a.code,
        {
          code: a.code,
          nameHe: a.nameHe,
          scope: a.scope === AttributeScope.PRODUCT ? 'product' : 'variant',
          filterable: a.filterable,
          sortOrder: a.sortOrder,
          values: new Map(
            a.values.map((v) => [
              v.code,
              { code: v.code, labelHe: v.labelHe, hex: v.swatchHex, sortOrder: v.sortOrder },
            ]),
          ),
        },
      ]),
    );

    // Shown only with an active variant, a visible category and a clean product photo (decisions 60, 116).
    const snapshotProducts: SnapshotProduct[] = products
      .map((p) => ({ p, photos: photosOf(this.storage, p.images) }))
      .filter(({ p, photos }) => p.variants.length > 0 && categoriesById.has(p.categoryId) && photos.image !== null)
      .map(({ p, photos }) => {
        const productAttributes = new Map<string, Set<string>>();
        for (const { attributeValue } of p.attributeValues) {
          const code = attributeValue.attribute.code;
          if (!productAttributes.has(code)) productAttributes.set(code, new Set());
          productAttributes.get(code)!.add(attributeValue.code);
        }
        return {
          id: p.id,
          slug: p.slug,
          modelName: p.modelName,
          nameHe: p.nameHe,
          categoryId: p.categoryId,
          roomSlugs: new Set(p.rooms.filter((r) => r.room.active).map((r) => r.room.slug)),
          sortOrder: p.sortOrder,
          popularity: p.popularity,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          goesWithAutofill: p.goesWithAutofill,
          similarAutofill: p.similarAutofill,
          picks: {
            goesWith: p.relations.filter((r) => r.kind === RelationKind.goes_with).map((r) => r.relatedId),
            similar: p.relations.filter((r) => r.kind === RelationKind.similar).map((r) => r.relatedId),
          },
          attributes: productAttributes,
          variants: p.variants.map((v) => ({
            id: v.id,
            sku: v.sku,
            price: v.price,
            compareAtPrice: v.compareAtPrice,
            memberPrice: v.memberPrice,
            fulfillment: FULFILLMENT[v.fulfillment],
            leadTimeDays: v.leadTimeDays,
            sortOrder: v.sortOrder,
            widthCm: v.widthCm.toNumber(),
            depthCm: v.depthCm.toNumber(),
            options: new Map(v.attributeValues.map(({ attributeValue: av }) => [av.attribute.code, av.code])),
          })),
          bestseller: p.bestseller,
          ...photos,
          image: photos.image!,
        };
      });

    return {
      products: snapshotProducts,
      categoriesById,
      categories: new Map([...categoriesById.values()].map((c) => [c.slug, c])),
      attributes: snapshotAttributes,
      rooms: new Map(
        rooms.map((r) => [
          r.slug,
          {
            id: r.id,
            slug: r.slug,
            nameHe: r.nameHe,
            sortOrder: r.sortOrder,
            header: listingHeader(this.storage, r.introHe, r.headerImage),
          },
        ]),
      ),
    };
  }

  /**
   * Full product page (PRD-01..PRD-08), or null when the product is missing or inactive. `saleRules`: the live sale
   * rules of the request; each variant gets its `salePrice` like a cart line (spec §6.1).
   */
  async findProductDetail(
    slug: string,
    snapshot: CatalogSnapshot,
    saleRules: readonly SaleRule[],
  ): Promise<ProductDetail | null> {
    const p = await this.prisma.product.findFirst({
      where: { slug, active: true, category: { active: true } },
      include: {
        rooms: { include: { room: true }, where: { room: { active: true } } },
        attributeValues: { include: { attributeValue: { include: { attribute: true } } } },
        images: { orderBy: imageOrder },
        variants: {
          where: { active: true },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          include: {
            attributeValues: { include: { attributeValue: { include: { attribute: true } } } },
          },
        },
      },
    });
    const category = p && snapshot.categoriesById.get(p.categoryId);
    // Same rule as the listings: no clean product photo, no product page (decision 116).
    if (!p || !category || p.variants.length === 0 || !p.images.some((i) => i.kind === 'CUTOUT')) return null;

    // Product-level attributes, grouped for the spec table.
    const specs = new Map<string, { code: string; nameHe: string; sortOrder: number; valuesHe: string[] }>();
    for (const { attributeValue: av } of p.attributeValues) {
      const spec = specs.get(av.attribute.code) ?? {
        code: av.attribute.code,
        nameHe: av.attribute.nameHe,
        sortOrder: av.attribute.sortOrder,
        valuesHe: [],
      };
      spec.valuesHe.push(av.labelHe);
      specs.set(spec.code, spec);
    }

    // Variant selectors: every variant attribute that is used, in attribute order.
    type Axis = OptionAxis & { sortOrder: number; valueOrder: Map<string, number> };
    const axes = new Map<string, Axis>();
    for (const v of p.variants) {
      for (const { attributeValue: av } of v.attributeValues) {
        const axis: Axis = axes.get(av.attribute.code) ?? {
          code: av.attribute.code,
          nameHe: av.attribute.nameHe,
          sortOrder: av.attribute.sortOrder,
          values: [],
          valueOrder: new Map(),
        };
        if (!axis.valueOrder.has(av.code)) {
          axis.valueOrder.set(av.code, av.sortOrder);
          axis.values.push({ code: av.code, labelHe: av.labelHe, hex: av.swatchHex });
        }
        axes.set(axis.code, axis);
      }
    }

    const attributeAxes: OptionAxis[] = [...axes.values()]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(({ code, nameHe, values, valueOrder }) => ({
        code,
        nameHe,
        values: [...values].sort((a, b) => valueOrder.get(a.code)! - valueOrder.get(b.code)!),
      }));
    const size = axes.has(SIZE_AXIS)
      ? null
      : sizeAxis(p.variants.map((v) => ({ widthCm: v.widthCm.toNumber(), depthCm: v.depthCm.toNumber() })));
    const optionAxes = size
      ? insertSizeAxis(attributeAxes, size.axis, {
          fabricOrder: snapshot.attributes.get('fabric')?.sortOrder,
          axisOrder: (code) => axes.get(code)!.sortOrder,
        })
      : attributeAxes;

    return {
      id: p.id,
      slug: p.slug,
      modelName: p.modelName,
      nameHe: p.nameHe,
      descriptionHe: p.descriptionHe,
      breadcrumbs: category.pathIds.map((id) => {
        const c = snapshot.categoriesById.get(id)!;
        return { slug: c.slug, nameHe: c.nameHe };
      }),
      rooms: p.rooms.map((r) => ({ slug: r.room.slug, nameHe: r.room.nameHe })),
      specs: [...specs.values()]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(({ code, nameHe, valuesHe }) => ({ code, nameHe, valuesHe })),
      countryOfOrigin: p.countryOfOrigin,
      warrantyMonths: p.warrantyMonths,
      careHe: p.careHe,
      requiresAssembly: p.requiresAssembly,
      // Photos for every color here; each variant gets the photos of its color (decision 62).
      images: p.images.filter((i) => i.colorValueId === null).map((i) => detailImage(this.storage, i)),
      optionAxes,
      variants: p.variants.map((v, index) => ({
        id: v.id,
        sku: v.sku,
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        salePrice: salePrice(
          { productId: p.id, categoryPathIds: category.pathIds, price: v.price, compareAtPrice: v.compareAtPrice },
          saleRules,
        ),
        memberPrice: v.memberPrice,
        inStock:
          v.fulfillment !== DbFulfillment.OUT_OF_STOCK && (v.fulfillment !== DbFulfillment.IN_STOCK || v.stock > 0),
        fulfillment: FULFILLMENT[v.fulfillment],
        leadTimeDays: v.leadTimeDays,
        productionDays: v.productionDays,
        expectedAt: v.expectedAt ? v.expectedAt.toISOString().slice(0, 10) : null,
        dimensions: toDimensions(v),
        options: {
          ...Object.fromEntries(v.attributeValues.map(({ attributeValue: av }) => [av.attribute.code, av.code])),
          ...(size ? { [SIZE_AXIS]: size.codes[index]! } : {}),
        },
        images: p.images
          .filter(
            (i) => i.colorValueId !== null && v.attributeValues.some((a) => a.attributeValueId === i.colorValueId),
          )
          .map((i) => detailImage(this.storage, i)),
      })),
    };
  }
}

function buildCategoryTree(
  rows: {
    id: number;
    slug: string;
    nameHe: string;
    parentId: number | null;
    sortOrder: number;
    attributes: { attribute: { code: string } }[];
  }[],
): Map<number, SnapshotCategory> {
  const byId = new Map<number, SnapshotCategory>(
    rows.map((c) => [
      c.id,
      {
        id: c.id,
        slug: c.slug,
        nameHe: c.nameHe,
        parentId: c.parentId,
        sortOrder: c.sortOrder,
        descendantIds: new Set([c.id]),
        pathIds: [],
        attributeCodes: c.attributes.map((a) => a.attribute.code),
      },
    ]),
  );

  for (const category of byId.values()) {
    // Walk up to the root; a category under an inactive parent is dropped from the tree.
    const path: number[] = [];
    let current: SnapshotCategory | undefined = category;
    while (current) {
      path.unshift(current.id);
      if (current.parentId === null) break;
      current = byId.get(current.parentId);
      if (!current) path.length = 0;
    }
    category.pathIds = path;
    for (const ancestorId of path) byId.get(ancestorId)?.descendantIds.add(category.id);
  }

  for (const [id, category] of byId) {
    if (category.pathIds.length === 0) byId.delete(id);
  }
  return byId;
}

function toDimensions(v: {
  widthCm: Prisma.Decimal;
  depthCm: Prisma.Decimal;
  heightCm: Prisma.Decimal;
  weightKg: Prisma.Decimal | null;
  seatHeightCm: Prisma.Decimal | null;
  seatDepthCm: Prisma.Decimal | null;
  chaiseWidthCm: Prisma.Decimal | null;
  chaiseDepthCm: Prisma.Decimal | null;
}): Dimensions {
  const n = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());
  return {
    widthCm: v.widthCm.toNumber(),
    depthCm: v.depthCm.toNumber(),
    heightCm: v.heightCm.toNumber(),
    weightKg: n(v.weightKg),
    seatHeightCm: n(v.seatHeightCm),
    seatDepthCm: n(v.seatDepthCm),
    chaiseWidthCm: n(v.chaiseWidthCm),
    chaiseDepthCm: n(v.chaiseDepthCm),
  };
}

/** A product-page photo: clean photos (CUTOUT) are marked so the gallery can lead with one (D3). */
/** A category / room page header (D4); the photo is decorative (`alt=""`), the h1 and the intro carry the meaning. */
export function listingHeader(
  storage: StorageProvider,
  introHe: string | null,
  image: ContentImage | null,
): ListingHeaderView | null {
  if (!introHe && !image) return null;
  return { introHe: introHe || null, image: image ? contentImageRef(storage, image, '') : null };
}

function detailImage(storage: StorageProvider, image: Parameters<typeof imageRef>[1]): ImageRef {
  const ref = imageRef(storage, image);
  return image.kind === 'CUTOUT' ? { ...ref, clean: true } : ref;
}
