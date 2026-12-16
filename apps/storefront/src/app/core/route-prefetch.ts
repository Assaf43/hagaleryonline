import { inject } from '@angular/core';
import type { ActivatedRouteSnapshot, ResolveFn } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { listingDefaultSort, listingHeading, listingScope, type ListingKind } from '../catalog/listing-heading';
import { parseListing, toApiParams } from '../catalog/listing-state';
import { ContentApi } from '../content/content.api';
import { MenuData } from '../layout/menu-data';
import { CatalogApi } from './catalog.api';
import { PrefetchCache } from './prefetch-cache';

/**
 * Route resolvers that run the requests the next page is about to make (Task 5): the router keeps the old page on
 * screen until they are answered, and the page then gets them from PrefetchCache in its first render. They resolve
 * to nothing and never fail; the page still owns its loading, 404, 410 and retry states. They run on a path change
 * only (`runGuardsAndResolvers` default), so filters, sort, "load more" and variant picks load in place as before.
 */
const prefetch =
  (work: (route: ActivatedRouteSnapshot) => Promise<unknown>): ResolveFn<true> =>
  async (route) => {
    await inject(PrefetchCache).record(() => work(route));
    return true as const;
  };

const slugOf = (route: ActivatedRouteSnapshot) => route.paramMap.get('slug') ?? '';

export const homePrefetch: ResolveFn<true> = (route, state) => {
  const content = inject(ContentApi);
  return prefetch(() => content.home())(route, state);
};

export const productPrefetch: ResolveFn<true> = (route, state) => {
  const api = inject(CatalogApi);
  return prefetch((r) => {
    const slug = slugOf(r);
    return Promise.all([api.product(slug), firstValueFrom(api.related(slug)).catch(() => null)]);
  })(route, state);
};

export const listingPrefetch: ResolveFn<true> = (route, state) => {
  const api = inject(CatalogApi);
  const menu = inject(MenuData);
  return prefetch(async (r) => {
    const kind = r.data['kind'] as ListingKind;
    const raw = Object.fromEntries(r.queryParamMap.keys.map((k) => [k, r.queryParamMap.get(k) ?? undefined]));
    const q = (r.queryParamMap.get('q') ?? '').trim().slice(0, 100);
    const scope = listingScope(kind, slugOf(r), q);
    const listing = parseListing(raw, listingDefaultSort(kind));
    const pages = Array.from({ length: listing.page }, (_, i) => i + 1);
    await Promise.all([menu.load(), ...pages.map((page) => api.products(toApiParams(listing, scope, page)))]);
    // The furniture-type chips' photos (the page's second round of requests).
    const heading = listingHeading(kind, scope, q, menu);
    await Promise.all(
      (heading?.links ?? []).map((l) => api.products({ category: l.slug, pageSize: '1' }).catch(() => null)),
    );
  })(route, state);
};

export const infoPrefetch: ResolveFn<true> = (route, state) => {
  const content = inject(ContentApi);
  return prefetch((r) => content.page(slugOf(r)))(route, state);
};

export const faqPrefetch: ResolveFn<true> = (route, state) => {
  const content = inject(ContentApi);
  return prefetch(() => content.faq())(route, state);
};

/** A staff preview (`?preview=`) is never prefetched: its answer must not be cached anywhere. */
export const landingPrefetch: ResolveFn<true> = (route, state) => {
  const content = inject(ContentApi);
  if (route.queryParamMap.has('preview')) return true;
  return prefetch((r) => content.landing(slugOf(r)))(route, state);
};
