import { HttpErrorResponse, HttpResponse, type HttpEvent, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, of, tap, throwError } from 'rxjs';

const TTL_MS = 15_000;

interface Entry {
  at: number;
  response?: HttpResponse<unknown>;
  error?: HttpErrorResponse;
}

/**
 * Keeps the old page on screen until the next page's data is there (Task 5, owner note 2: no empty page between
 * screens). A route resolver runs the same GET requests the page is about to make, inside `record()`; the router waits
 * for it, and the page's own requests are then answered from here, once each, before the first paint. Errors are
 * replayed too, so 404 / 410 / 503 / retry stay in the page code. Entries are one-shot and expire after 15 s.
 */
@Injectable({ providedIn: 'root' })
export class PrefetchCache {
  private readonly entries = new Map<string, Entry>();
  private recording = 0;

  async record<T>(work: () => Promise<T>): Promise<void> {
    this.recording++;
    try {
      await work();
    } catch {
      // A resolver never fails the navigation: the page makes the request itself and shows its own error state.
    } finally {
      this.recording--;
    }
  }

  get isRecording(): boolean {
    return this.recording > 0;
  }

  store(key: string, entry: Omit<Entry, 'at'>): void {
    this.entries.set(key, { ...entry, at: Date.now() });
  }

  take(key: string): Entry | undefined {
    const entry = this.entries.get(key);
    this.entries.delete(key);
    return entry && Date.now() - entry.at <= TTL_MS ? entry : undefined;
  }
}

/** Serves a recorded GET once; records GETs made while a resolver runs. */
export const prefetchInterceptor: HttpInterceptorFn = (req, next): Observable<HttpEvent<unknown>> => {
  if (req.method !== 'GET') return next(req);
  const cache = inject(PrefetchCache);
  const key = req.urlWithParams;
  const hit = cache.take(key);
  if (hit?.response) return of(hit.response.clone());
  if (hit?.error) return throwError(() => hit.error);
  if (!cache.isRecording) return next(req);
  return next(req).pipe(
    tap({
      next: (event) => {
        if (event instanceof HttpResponse) cache.store(key, { response: event });
      },
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse) cache.store(key, { error });
      },
    }),
  );
};
