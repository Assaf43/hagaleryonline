import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  Injector,
  PendingTasks,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { combineLatest } from 'rxjs';
import { LucideChevronLeft, LucideSlidersHorizontal, LucideX } from '@lucide/angular';
import type { ImageRef, ProductCard as Card, ProductListResponse, ProductSort } from '@hg/models';
import { PageMeta } from '../core/page-meta';
import { SITE_ORIGIN } from '../core/server-tokens';
import { breadcrumbJsonLd, crumbItems } from '../core/structured-data';
import { productCount } from '../core/format';
import { MenuData } from '../layout/menu-data';
import { CatalogApi } from '../core/catalog.api';
import {
  type Heading,
  type ListingKind,
  type ListingScope,
  introDescription,
  listingDefaultSort,
  listingHeading,
  listingPath,
  listingScope,
} from './listing-heading';

export type { ListingKind } from './listing-heading';
import { FiltersPanel } from './filters-panel';
import {
  PAGE_SIZE,
  SORT_LABELS,
  activeChips,
  clearFilters,
  filterCount,
  parseListing,
  setSort,
  toApiParams,
  toUrlParams,
  type ListingState,
} from './listing-state';
import { ListingHeader } from './listing-header';
import { ProductCard } from './product-card';
import { ResponsiveImage } from './responsive-image';
import { WidthChips, widthChips } from './width-chips';

/**
 * Category, room and search-results pages (CAT-01, CAT-03..CAT-10, NAV-03): product grid,
 * filters, active-filter chips, sort and "load more". The whole state lives in the URL (CAT-08),
 * so the server renders the same page a shared link shows.
 */
@Component({
  selector: 'hg-listing-page',
  imports: [
    CdkTrapFocus,
    RouterLink,
    FiltersPanel,
    ListingHeader,
    ProductCard,
    ResponsiveImage,
    WidthChips,
    LucideChevronLeft,
    LucideSlidersHorizontal,
    LucideX,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './listing.page.html',
  styleUrl: './listing.page.scss',
})
export class ListingPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(CatalogApi);
  private readonly menu = inject(MenuData);
  private readonly meta = inject(PageMeta);
  private readonly origin = inject(SITE_ORIGIN);
  private readonly tasks = inject(PendingTasks);
  private readonly document = inject(DOCUMENT);
  private readonly filtersBox = viewChild<ElementRef<HTMLDialogElement>>('filtersBox');
  private readonly filterButton = viewChild<ElementRef<HTMLButtonElement>>('filterButton');

  protected readonly kind = this.route.snapshot.data['kind'] as ListingKind;
  private readonly defaultSort = listingDefaultSort(this.kind);
  protected readonly state = signal<ListingState>(parseListing({}, this.defaultSort));
  protected readonly response = signal<ProductListResponse | null>(null);
  protected readonly items = signal<Card[]>([]);
  protected readonly heading = signal<Heading | null>(null);
  protected readonly query = signal('');
  protected readonly loading = signal(false);
  /** The polite live region's text: the result count, or what "load more" added (audit F-04). */
  protected readonly announcement = signal('');
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly error = signal(false);
  protected readonly notFound = signal(false);
  protected readonly filtersOpen = signal(false);
  /** A photo per furniture-type link, from the type's first product. */
  protected readonly linkImages = signal<Record<string, ImageRef | null>>({});

  protected readonly sorts = Object.entries(SORT_LABELS) as [ProductSort, string][];
  protected readonly chips = computed(() => activeChips(this.state(), this.response()?.facets ?? []));
  protected readonly filters = computed(() => filterCount(this.state()));
  protected readonly total = computed(() => this.response()?.total ?? 0);
  protected readonly hasMore = computed(() => this.items().length < this.total());
  protected readonly nextPage = computed(() =>
    toUrlParams({ ...this.state(), page: this.state().page + 1 }, this.defaultSort),
  );
  protected readonly count = productCount;
  /** Quick width chips (D4): links to each width range with the other filters kept. */
  protected readonly widthChipLinks = computed(() =>
    widthChips(this.state(), this.response()?.widthBuckets ?? [], this.defaultSort).map((c) => ({
      ...c,
      params: this.withQuery(c.params),
    })),
  );

  /** Scope + filters + sort (no page): when it changes the list starts over. */
  private listKey = '';
  private scope: ListingScope = {};
  private request = 0;

  constructor() {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(([params, query]) => {
        const raw = Object.fromEntries(query.keys.map((k) => [k, query.get(k) ?? undefined]));
        const slug = params.get('slug') ?? '';
        const q = (query.get('q') ?? '').trim().slice(0, 100);
        this.scope = listingScope(this.kind, slug, q);
        this.query.set(q);
        this.state.set(parseListing(raw, this.defaultSort));
        void this.tasks.run(() => this.load());
      });
    inject(DestroyRef).onDestroy(() => this.document.body.classList.remove('no-scroll'));
  }

  protected retry() {
    void this.tasks.run(() => this.load());
  }

  // ---------- Loading ----------

  private async load() {
    const request = ++this.request;
    const state = this.state();
    const key = JSON.stringify([this.scope, { ...state, page: 1 }]);
    const loaded = Math.ceil(this.items().length / PAGE_SIZE);
    const append = key === this.listKey && state.page === loaded + 1;
    // Pages to fetch: just the next one after "load more", else every page up to `page`.
    const pages = append ? [state.page] : Array.from({ length: state.page }, (_, i) => i + 1);

    this.loading.set(true);
    this.error.set(false);
    try {
      const [, ...results] = await Promise.all([
        this.menu.load(),
        ...pages.map((page) => this.api.products(toApiParams(state, this.scope, page))),
      ]);
      if (request !== this.request) return;
      const heading = this.buildHeading();
      if (!heading) {
        this.notFound.set(true);
        this.meta.notFound();
        return;
      }
      this.notFound.set(false);
      this.heading.set(heading);
      await this.loadLinkImages(heading);
      if (request !== this.request) return;
      this.listKey = key;
      const items = results.flatMap((r) => r.items);
      const before = append ? this.items().length : 0;
      this.items.set(append ? [...this.items(), ...items] : items);
      this.response.set(results[results.length - 1]);
      this.setMeta(heading);
      const total = this.total();
      this.announcement.set(
        append && items.length
          ? `נטענו עוד ${productCount(items.length)} (${this.items().length} מתוך ${total})`
          : `נמצאו ${productCount(total)}`,
      );
      // "Load more": the focus goes to the first new card, not back to the top of the page (audit F-03).
      if (append && items.length) this.focusAfterRender(() => this.cardLink(before));
    } catch {
      if (request === this.request) {
        this.error.set(true);
        // A failed first load is a server error for search engines; a failed "load more" keeps the page as is.
        if (!append) this.meta.serverError();
      }
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  private async loadLinkImages(heading: Heading) {
    const known = this.linkImages();
    const missing = heading.links.map((l) => l.slug).filter((slug) => !(slug in known));
    if (!missing.length) return;
    const found = await Promise.all(
      missing.map((category) =>
        this.api.products({ category, pageSize: '1' }).then(
          (r) => [category, r.items[0]?.image ?? null] as const,
          () => [category, null] as const,
        ),
      ),
    );
    this.linkImages.update((images) => ({ ...images, ...Object.fromEntries(found) }));
  }

  private buildHeading(): Heading | null {
    return listingHeading(this.kind, this.scope, this.query(), this.menu);
  }

  private setMeta(heading: Heading) {
    const s = this.state();
    const path = listingPath(this.kind, this.scope);
    // Same crumbs as the page shows; the current one (no link) is this page. Search has none.
    const intro = this.response()?.header?.introHe;
    const jsonLd = this.kind === 'search' ? undefined : breadcrumbJsonLd(crumbItems(heading.crumbs, path, this.origin));
    this.meta.set({
      title: heading.title,
      description: intro ? introDescription(intro) : heading.description,
      path,
      jsonLd,
      image: this.items()[0]?.image?.url,
      // Filtered, sorted, paged and search views point search engines to the plain page.
      noindex: this.kind === 'search' || filterCount(s) > 0 || s.sort !== this.defaultSort || s.page > 1,
    });
  }

  // ---------- Changes ----------

  protected apply(state: ListingState): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.withQuery(toUrlParams(state, this.defaultSort)),
    });
  }

  /** A chip removes its filter; the focus stays on the chips (the one now in its place), or "סינון" (audit F-03). */
  protected removeChip(state: ListingState, index: number) {
    void this.apply(state).then(() =>
      this.focusAfterRender(() => {
        const chips = this.host.nativeElement.querySelectorAll<HTMLElement>('.active-filters .chip');
        return chips[Math.min(index, chips.length - 1)] ?? this.filterButton()?.nativeElement ?? null;
      }),
    );
  }

  /** "ניקוי הכל" outside the filters panel: the chips go, so the focus goes to "סינון". */
  protected clearAllFromPage() {
    void this.apply(clearFilters(this.state())).then(() =>
      this.focusAfterRender(() => this.filterButton()?.nativeElement ?? null),
    );
  }

  private focusAfterRender(target: () => HTMLElement | null) {
    afterNextRender(() => target()?.focus(), { injector: this.injector });
  }

  private cardLink(index: number): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>(`ul.product-grid > li:nth-child(${index + 1}) .title a`);
  }

  protected sortChanged(sort: string) {
    this.apply(setSort(this.state(), sort as ProductSort));
  }

  protected clearAll() {
    this.apply(clearFilters(this.state()));
  }

  /** "Load more" is a real link (crawlable, works before hydration); in the app it appends. */
  protected loadMore(event: MouseEvent) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.urlFor(this.nextPage()),
      replaceUrl: true,
    });
  }

  protected urlFor(params: Record<string, string>) {
    return this.withQuery(params);
  }

  private withQuery(params: Record<string, string>) {
    return this.kind === 'search' ? { q: this.query(), ...params } : params;
  }

  // ---------- Filters panel: a native modal <dialog> on every screen size (audit F-02) ----------

  protected openFilters() {
    const dialog = this.filtersBox()?.nativeElement;
    if (!dialog || dialog.open) return;
    this.filtersOpen.set(true);
    this.document.body.classList.add('no-scroll');
    // showModal makes the rest of the page inert, so Tab / Shift+Tab stay in the panel.
    dialog.showModal();
    this.focusAfterRender(() => dialog.querySelector<HTMLElement>('.drawer-close'));
  }

  protected closeFilters() {
    const dialog = this.filtersBox()?.nativeElement;
    if (dialog?.open) dialog.close();
    else this.filtersClosed();
  }

  /** Escape: our own handling, so it behaves the same where <dialog> has no native cancel. */
  protected filtersEscape(event: Event) {
    event.preventDefault();
    this.closeFilters();
  }

  /** A click outside the panel lands on the <dialog> box itself (its ::backdrop). */
  protected filtersBackdropClick(event: MouseEvent) {
    if (event.target === this.filtersBox()?.nativeElement) this.closeFilters();
  }

  /** The dialog closed (our close, or the browser's own): state, scroll and the focus back on "סינון". */
  protected filtersClosed() {
    if (!this.filtersOpen()) return;
    this.filtersOpen.set(false);
    this.document.body.classList.remove('no-scroll');
    this.filterButton()?.nativeElement.focus();
  }
}
