import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { PrefetchCache, prefetchInterceptor } from './prefetch-cache';

describe('PrefetchCache', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let cache: PrefetchCache;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([prefetchInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    cache = TestBed.inject(PrefetchCache);
  });

  afterEach(() => vi.useRealTimers());

  it('serves a GET recorded by a resolver once, without a second request', async () => {
    const done = cache.record(() => firstValueFrom(http.get('/api/products/alba')));
    backend.expectOne('/api/products/alba').flush({ slug: 'alba' });
    await done;
    expect(await firstValueFrom(http.get('/api/products/alba'))).toEqual({ slug: 'alba' });
    backend.expectNone('/api/products/alba');
    // One-shot: the next request goes to the network again.
    void firstValueFrom(http.get('/api/products/alba'));
    backend.expectOne('/api/products/alba').flush({});
  });

  it('replays an error, so the page shows its own 404', async () => {
    const done = cache.record(() => firstValueFrom(http.get('/api/products/gone')));
    backend.expectOne('/api/products/gone').flush({}, { status: 404, statusText: 'Not Found' });
    await done;
    await expect(firstValueFrom(http.get('/api/products/gone'))).rejects.toMatchObject({ status: 404 });
    backend.expectNone('/api/products/gone');
  });

  it('records nothing outside a resolver, and forgets after 15 s', async () => {
    void firstValueFrom(http.get('/api/rooms'));
    backend.expectOne('/api/rooms').flush([]);
    void firstValueFrom(http.get('/api/rooms'));
    backend.expectOne('/api/rooms').flush([]);

    vi.useFakeTimers();
    const done = cache.record(() => firstValueFrom(http.get('/api/content/faq')));
    backend.expectOne('/api/content/faq').flush([]);
    await done;
    vi.advanceTimersByTime(15_001);
    void firstValueFrom(http.get('/api/content/faq'));
    backend.expectOne('/api/content/faq').flush([]);
  });

  it('keys on the full URL with its query', async () => {
    const done = cache.record(() => firstValueFrom(http.get('/api/products', { params: { category: 'sofas' } })));
    backend.expectOne('/api/products?category=sofas').flush({ items: [] });
    await done;
    void firstValueFrom(http.get('/api/products', { params: { category: 'beds' } }));
    backend.expectOne('/api/products?category=beds').flush({ items: [] });
  });

  // Review (9d-2): only the public catalog and content answers a resolver makes are kept; a user's own GET made
  // while a resolver runs (cart, account, suggestions) is never stored and replayed.
  it('never records a GET outside the public catalog and content', async () => {
    const done = cache.record(async () => {
      const own = firstValueFrom(http.get('/api/cart'));
      const me = firstValueFrom(http.get('/api/account/me'));
      const suggest = firstValueFrom(http.get('/api/search/suggest', { params: { q: 'a' } }));
      backend.expectOne('/api/cart').flush({ lines: [1] });
      backend.expectOne('/api/account/me').flush({ id: 1 });
      backend.expectOne('/api/search/suggest?q=a').flush({ products: [] });
      await Promise.all([own, me, suggest]);
    });
    await done;
    void firstValueFrom(http.get('/api/cart'));
    backend.expectOne('/api/cart').flush({ lines: [] });
    void firstValueFrom(http.get('/api/account/me'));
    backend.expectOne('/api/account/me').flush({});
    void firstValueFrom(http.get('/api/search/suggest', { params: { q: 'a' } }));
    backend.expectOne('/api/search/suggest?q=a').flush({});
  });

  it('keeps a leftover entry for the page when a new resolver consumes it', async () => {
    const first = cache.record(() => firstValueFrom(http.get('/api/products/alba')));
    backend.expectOne('/api/products/alba').flush({ slug: 'alba' });
    await first;
    // a second navigation to the same page within 15 s: its resolver is answered from the leftover...
    await cache.record(() => firstValueFrom(http.get('/api/products/alba')));
    backend.expectNone('/api/products/alba');
    // ...and the page still gets it without a request.
    expect(await firstValueFrom(http.get('/api/products/alba'))).toEqual({ slug: 'alba' });
    backend.expectNone('/api/products/alba');
  });

  it('stops waiting after 4 s, so a hanging API does not hold the old page', async () => {
    vi.useFakeTimers();
    let settled = false;
    const done = cache.record(() => firstValueFrom(http.get('/api/products/slow'))).then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(3_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(settled).toBe(true);
    expect(cache.isRecording).toBe(false);
    await done;
    backend.expectOne('/api/products/slow').flush({});
  });
});
