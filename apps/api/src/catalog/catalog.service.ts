import { Injectable } from '@nestjs/common';
import type {
  CategoryNode,
  ProductCard,
  ProductDetail,
  ProductListQuery,
  ProductListResponse,
  RelatedProducts,
  RoomMenuItem,
  SearchSuggestions,
  SitemapData,
} from '@hg/models';
import { CacheStore } from '../cache/cache-store.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PromotionsService } from '../promotions/promotions.service.js';
import type { SaleRule } from '../promotions/sale-price.js';
import type { CatalogSnapshot, SnapshotCategory, SnapshotProduct } from './catalog-snapshot.js';
import { CatalogRepository } from './catalog.repository.js';
import { queryProducts, salePricer, toCard } from './product-query.js';
import { relatedProducts } from './related.js';
import { SearchProvider } from './search/search-provider.js';
import { normalizeSearchText, tokenizeQuery } from './search/search-text.js';

/** Catalog read model TTL. Admin saves (catalog-admin) also invalidate the `catalog:` prefix right away. */
export const CATALOG_TTL_MS = 60_000;
const SUGGEST_PRODUCTS = 6;
const SUGGEST_CATEGORIES = 4;

@Injectable()
export class CatalogService {
  constructor(
    private readonly repository: CatalogRepository,
    private readonly search: SearchProvider,
    private readonly cache: CacheStore,
    private readonly promotions: PromotionsService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * The live sale rules for one request (decisions 118-119). Read next to the snapshot, never baked into it: a sale
   * that starts or ends shows without waiting for the 60 s snapshot cache (spec §6.1).
   */
  private saleRules(now: Date): Promise<SaleRule[]> {
    return this.promotions.saleRules(now);
  }

  snapshot(): Promise<CatalogSnapshot> {
    return this.cache.wrap('catalog:snapshot', CATALOG_TTL_MS, () => this.repository.loadSnapshot());
  }

  /** Category tree, limited to categories that have active products. */
  async categories(): Promise<CategoryNode[]> {
    const snapshot = await this.snapshot();
    const withProducts = categoriesWithProducts(snapshot);
    const toNode = (c: SnapshotCategory): CategoryNode => ({
      slug: c.slug,
      nameHe: c.nameHe,
      children: childrenOf(snapshot, c.id)
        .filter((child) => withProducts.has(child.id))
        .map(toNode),
    });
    return childrenOf(snapshot, null)
      .filter((c) => withProducts.has(c.id))
      .map(toNode);
  }

  /** Main menu (decision 44): rooms with products, each with its top-level furniture types. */
  async rooms(): Promise<RoomMenuItem[]> {
    const snapshot = await this.snapshot();
    return [...snapshot.rooms.values()]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((room) => {
        const topLevelIds = new Set(
          snapshot.products
            .filter((p) => p.roomSlugs.has(room.slug))
            .map((p) => snapshot.categoriesById.get(p.categoryId)!.pathIds[0]),
        );
        const categories = [...topLevelIds]
          .map((id) => snapshot.categoriesById.get(id)!)
          .sort(bySortOrder)
          .map((c) => ({ slug: c.slug, nameHe: c.nameHe }));
        return { slug: room.slug, nameHe: room.nameHe, categories, image: room.header?.image ?? null };
      })
      .filter((room) => room.categories.length > 0);
  }

  async products(query: ProductListQuery): Promise<ProductListResponse> {
    const now = new Date();
    const [snapshot, saleRules] = await Promise.all([this.snapshot(), this.saleRules(now)]);
    const searchScores = query.q ? await this.search.search(query.q) : undefined;
    return queryProducts(snapshot, query, { searchScores, now, saleRules });
  }

  async product(slug: string): Promise<ProductDetail | null> {
    const [snapshot, saleRules] = await Promise.all([this.snapshot(), this.saleRules(new Date())]);
    return this.repository.findProductDetail(slug, snapshot, saleRules);
  }

  /** "Goes with" and "similar" rows of a product page (PRD-12); null when the product is not shown. */
  async related(slug: string): Promise<RelatedProducts | null> {
    const snapshot = await this.snapshot();
    const product = snapshot.products.find((p) => p.slug === slug);
    if (!product) return null;
    const { goesWith, similar } = relatedProducts(snapshot, product);
    const now = new Date();
    const price = salePricer(snapshot, await this.saleRules(now));
    const card = (p: SnapshotProduct) => toCard(snapshot, p, p.variants, now, undefined, price);
    return { goesWith: goesWith.map(card), similar: similar.map(card) };
  }

  /** Cards of the given products in the given order (favorites, CMP-01); products not shown are left out. */
  async cards(ids: number[]): Promise<ProductCard[]> {
    if (ids.length === 0) return [];
    const snapshot = await this.snapshot();
    const byId = new Map(snapshot.products.map((p) => [p.id, p]));
    const now = new Date();
    const price = salePricer(snapshot, await this.saleRules(now));
    return ids
      .map((id) => byId.get(id))
      .filter((p) => p !== undefined)
      .map((p) => toCard(snapshot, p, p.variants, now, undefined, price));
  }

  /** What sitemap.xml lists (NFR-06): shown products, and categories/rooms that have one (like the menu). */
  async sitemap(): Promise<Omit<SitemapData, 'infoPages' | 'landingPages'>> {
    const snapshot = await this.snapshot();
    const withProducts = categoriesWithProducts(snapshot);
    const roomsWithProducts = new Set(snapshot.products.flatMap((p) => [...p.roomSlugs]));
    return {
      products: [...snapshot.products]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
        .map((p) => ({ slug: p.slug, updatedAt: p.updatedAt.toISOString() })),
      categories: [...snapshot.categoriesById.values()]
        .filter((c) => withProducts.has(c.id))
        .sort(bySortOrder)
        .map((c) => ({ slug: c.slug })),
      rooms: [...snapshot.rooms.values()]
        .filter((r) => roomsWithProducts.has(r.slug))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
        .map((r) => ({ slug: r.slug })),
    };
  }

  /** Autocomplete (SRC-01): best products and matching category names. */
  async suggest(q: string): Promise<SearchSuggestions> {
    const terms = tokenizeQuery(q);
    if (terms.length === 0) return { products: [], categories: [] };

    const now = new Date();
    const [snapshot, scores, saleRules] = await Promise.all([
      this.snapshot(),
      this.search.search(q),
      this.saleRules(now),
    ]);
    const { items } = queryProducts(snapshot, { pageSize: SUGGEST_PRODUCTS }, { searchScores: scores, now, saleRules });

    const withProducts = categoriesWithProducts(snapshot);
    const categories = [...snapshot.categoriesById.values()]
      .filter((c) => withProducts.has(c.id))
      .filter((c) => {
        const name = normalizeSearchText(c.nameHe);
        return terms.every((t) => name.includes(t)) || name.includes(normalizeSearchText(q));
      })
      .sort(bySortOrder)
      .slice(0, SUGGEST_CATEGORIES)
      .map((c) => ({ slug: c.slug, nameHe: c.nameHe }));

    return {
      products: items.map(({ slug, modelName, nameHe, priceFrom, image }) => ({
        slug,
        modelName,
        nameHe,
        priceFrom,
        image,
      })),
      categories,
    };
  }
}

function categoriesWithProducts(snapshot: CatalogSnapshot): Set<number> {
  const ids = new Set<number>();
  for (const p of snapshot.products) {
    for (const id of snapshot.categoriesById.get(p.categoryId)?.pathIds ?? []) ids.add(id);
  }
  return ids;
}

function childrenOf(snapshot: CatalogSnapshot, parentId: number | null): SnapshotCategory[] {
  return [...snapshot.categoriesById.values()].filter((c) => c.parentId === parentId).sort(bySortOrder);
}

function bySortOrder(a: SnapshotCategory, b: SnapshotCategory): number {
  return a.sortOrder - b.sortOrder || a.id - b.id;
}
