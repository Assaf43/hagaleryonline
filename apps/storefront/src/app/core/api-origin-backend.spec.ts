import { HttpRequest, type HttpEvent } from '@angular/common/http';
import { FetchBackend } from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { of, type Observable } from 'rxjs';
import { ApiOriginBackend } from './api-origin-backend';
import { API_ORIGIN } from './server-tokens';

// Task 6: the server reaches the API at API_URL, but the transfer cache must key on the public path, so the rewrite
// happens in the backend (after the cache interceptor), never in an interceptor.
describe('ApiOriginBackend', () => {
  function setup(origin?: string, pageOrigin = 'https://staging.example.test') {
    // The rewrite hands the request to FetchBackend's own handle (super), so that is what is stubbed.
    const handle = vi
      .spyOn(FetchBackend.prototype, 'handle')
      .mockImplementation((_req: HttpRequest<unknown>): Observable<HttpEvent<unknown>> => of());
    TestBed.configureTestingModule({
      providers: [
        { provide: DOCUMENT, useValue: { location: { origin: pageOrigin } } },
        ...(origin ? [{ provide: API_ORIGIN, useValue: origin }] : []),
      ],
    });
    return { backend: TestBed.inject(ApiOriginBackend), handle };
  }

  afterEach(() => vi.restoreAllMocks());

  // Angular warns NG02801 on the server unless the backend it is given is a FetchBackend (D5).
  it('is a FetchBackend, so the server render does not warn that fetch is off', () => {
    expect(setup('http://localhost:3000').backend).toBeInstanceOf(FetchBackend);
  });

  it('sends /api and /media to the API origin', () => {
    const { backend, handle } = setup('http://localhost:3000');
    backend.handle(new HttpRequest('GET', '/api/rooms')).subscribe();
    backend.handle(new HttpRequest('GET', '/media/a/b.webp')).subscribe();
    expect(handle.mock.calls.map(([r]) => r.url)).toEqual([
      'http://localhost:3000/api/rooms',
      'http://localhost:3000/media/a/b.webp',
    ]);
  });

  it('leaves other URLs and the browser (no API_ORIGIN) alone', () => {
    const server = setup('http://localhost:3000');
    server.backend.handle(new HttpRequest('GET', '/assets/x.json')).subscribe();
    expect(server.handle.mock.calls[0][0].url).toBe('/assets/x.json');
    TestBed.resetTestingModule();
    const browser = setup();
    browser.backend.handle(new HttpRequest('GET', '/api/rooms')).subscribe();
    expect(browser.handle.mock.calls.at(-1)?.[0].url).toBe('/api/rooms');
  });

  // Staging, 2026-12-15: Angular's server turns '/api/x' into an absolute URL on the page's own origin (platform-server
  // relativeUrlsTransformerInterceptorFn) before the backend sees it, so only the relative form was rewritten and the
  // render called itself: the web container never answered its health check.
  it('rewrites the absolute URL on the page origin that the server render actually sends', () => {
    const { backend, handle } = setup('http://api:3000', 'http://localhost:4000');
    backend.handle(new HttpRequest('GET', 'http://localhost:4000/api/content/home')).subscribe();
    backend.handle(new HttpRequest('GET', 'http://localhost:4000/api/products?category=sofas&page=2')).subscribe();
    backend.handle(new HttpRequest('GET', 'http://localhost:4000/media/a/b.webp')).subscribe();
    expect(handle.mock.calls.map(([r]) => r.url)).toEqual([
      'http://api:3000/api/content/home',
      'http://api:3000/api/products?category=sofas&page=2',
      'http://api:3000/media/a/b.webp',
    ]);
  });

  it('leaves another host and non-API paths on the page origin alone', () => {
    const { backend, handle } = setup('http://api:3000', 'http://localhost:4000');
    backend.handle(new HttpRequest('GET', 'https://other.example.test/api/rooms')).subscribe();
    backend.handle(new HttpRequest('GET', 'http://localhost:4000/assets/x.json')).subscribe();
    backend.handle(new HttpRequest('GET', 'http://localhost:4000/apix/y')).subscribe();
    expect(handle.mock.calls.map(([r]) => r.url)).toEqual([
      'https://other.example.test/api/rooms',
      'http://localhost:4000/assets/x.json',
      'http://localhost:4000/apix/y',
    ]);
  });
});
