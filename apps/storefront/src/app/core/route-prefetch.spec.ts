import { Component } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CatalogApi } from './catalog.api';
import { PrefetchCache, prefetchInterceptor } from './prefetch-cache';
import { listingPrefetch, productPrefetch } from './route-prefetch';

@Component({ template: 'page' })
class Page {}

const settle = () => new Promise((r) => setTimeout(r));

// Task 5: the router keeps the old page until the next page's requests are answered; the page then gets them from
// memory, so it renders with its data and nothing is fetched twice.
describe('route prefetch', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([prefetchInterceptor])),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'product/:slug', component: Page, resolve: { ready: productPrefetch } },
          { path: 'category/:slug', component: Page, data: { kind: 'category' }, resolve: { ready: listingPrefetch } },
          { path: '', component: Page },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create('/');
  });

  it('activates the product page only after its requests, which the page then gets without a second fetch', async () => {
    const nav = harness.navigateByUrl('/product/alba');
    await settle();
    expect(TestBed.inject(Router).url).toBe('/'); // the old page is still there
    http.expectOne('/api/products/alba').flush({ slug: 'alba', variants: [] });
    http.expectOne('/api/products/alba/related').flush({ goesWith: [], similar: [] });
    await nav;
    expect(TestBed.inject(Router).url).toBe('/product/alba');
    expect(await TestBed.inject(CatalogApi).product('alba')).toEqual({ slug: 'alba', variants: [] });
    http.expectNone('/api/products/alba');
  });

  it('a failed request does not block the navigation and the page sees the same error', async () => {
    const nav = harness.navigateByUrl('/product/gone');
    await settle();
    http.expectOne('/api/products/gone').flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne('/api/products/gone/related').flush({}, { status: 404, statusText: 'Not Found' });
    await nav;
    expect(TestBed.inject(Router).url).toBe('/product/gone');
    await expect(TestBed.inject(CatalogApi).product('gone')).rejects.toMatchObject({ status: 404 });
  });

  it('a query-only change (filters, sort, "load more") does not run the resolver', async () => {
    const nav = harness.navigateByUrl('/category/sofas');
    await settle();
    http.expectOne('/api/rooms').flush([]);
    http.expectOne('/api/categories').flush([{ slug: 'sofas', nameHe: 'ספות', children: [] }]);
    http.expectOne((r) => r.url === '/api/products' && r.params.get('category') === 'sofas').flush({ items: [] });
    await nav;
    const record = vi.spyOn(TestBed.inject(PrefetchCache), 'record');
    await harness.navigateByUrl('/category/sofas?sort=price_asc');
    expect(record).not.toHaveBeenCalled();
    http.expectNone((r) => r.url === '/api/products');
  });
});
