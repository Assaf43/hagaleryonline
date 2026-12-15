import { FetchBackend, type HttpBackend, type HttpEvent, type HttpRequest } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { API_ORIGIN } from './server-tokens';

/**
 * Server render: sends `/api` and `/media` requests straight to the API process (API_URL). It is the backend, not an
 * interceptor, so the HTTP transfer cache (an interceptor) stores the response under the public path `/api/...` that
 * the browser looks up after hydration; an interceptor rewrite keyed it on the internal address and every SSR
 * request ran again in the browser (Task 6). It also keeps the internal address out of the page's ng-state.
 */
@Injectable({ providedIn: 'root' })
export class ApiOriginBackend implements HttpBackend {
  private readonly next = inject(FetchBackend);
  private readonly origin = inject(API_ORIGIN, { optional: true });

  handle(req: HttpRequest<unknown>): Observable<HttpEvent<unknown>> {
    if (!this.origin || !/^\/(api|media)\//.test(req.url)) return this.next.handle(req);
    return this.next.handle(req.clone({ url: `${this.origin}${req.url}` }));
  }
}
