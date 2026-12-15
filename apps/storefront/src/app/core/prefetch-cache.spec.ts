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
    const done = cache.record(() => firstValueFrom(http.get('/api/faq')));
    backend.expectOne('/api/faq').flush([]);
    await done;
    vi.advanceTimersByTime(15_001);
    void firstValueFrom(http.get('/api/faq'));
    backend.expectOne('/api/faq').flush([]);
  });

  it('keys on the full URL with its query', async () => {
    const done = cache.record(() => firstValueFrom(http.get('/api/products', { params: { category: 'sofas' } })));
    backend.expectOne('/api/products?category=sofas').flush({ items: [] });
    await done;
    void firstValueFrom(http.get('/api/products', { params: { category: 'beds' } }));
    backend.expectOne('/api/products?category=beds').flush({ items: [] });
  });
});
