import { DOCUMENT } from '@angular/common';
import { FetchBackend, type HttpEvent, type HttpRequest } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { API_ORIGIN } from './server-tokens';

const API_PATH = /^\/(api|media)\//;

/**
 * Server render: sends `/api` and `/media` requests straight to the API process (API_URL). It is the backend, not an
 * interceptor, so the HTTP transfer cache (an interceptor) stores the response under the public path `/api/...` that
 * the browser looks up after hydration; an interceptor rewrite keyed it on the internal address and every SSR
 * request ran again in the browser (Task 6). It also keeps the internal address out of the page's ng-state.
 *
 * On the server Angular has already made the URL absolute on the page's own origin (platform-server's relative-URL
 * interceptor runs before the backend), so that form is rewritten too; without it the render requested the storefront
 * itself and never finished (staging, 2026-12-15). Another host is never touched.
 *
 * It extends FetchBackend instead of wrapping it: Angular's server warns NG02801 ("HttpClient is not configured to use
 * fetch") whenever the backend it is handed is not `instanceof FetchBackend` (design round D5).
 */
@Injectable({ providedIn: 'root' })
export class ApiOriginBackend extends FetchBackend {
  private readonly origin = inject(API_ORIGIN, { optional: true });
  private readonly pageOrigin = inject(DOCUMENT).location?.origin;

  override handle(req: HttpRequest<unknown>): Observable<HttpEvent<unknown>> {
    const path = this.origin ? this.apiPath(req.url) : null;
    return super.handle(path === null ? req : req.clone({ url: `${this.origin}${path}` }));
  }

  /** The path and query of an API / media request on this site, else null. */
  private apiPath(url: string): string | null {
    if (url.startsWith('/')) return API_PATH.test(url) ? url : null;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (!this.pageOrigin || parsed.origin !== this.pageOrigin || !API_PATH.test(parsed.pathname)) return null;
    return `${parsed.pathname}${parsed.search}`;
  }
}
