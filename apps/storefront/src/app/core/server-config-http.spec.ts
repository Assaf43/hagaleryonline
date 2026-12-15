import { HttpBackend } from '@angular/common/http';
import { config } from '../app.config.server';
import { appConfig } from '../app.config';
import { ApiOriginBackend } from './api-origin-backend';

// Task 6: no interceptor rewrites the URL (that ran before the transfer cache and keyed it on the internal address);
// the server config swaps the backend instead.
describe('server HTTP config', () => {
  const flat = (p: unknown[]): unknown[] => p.flatMap((x) => (Array.isArray(x) ? flat(x) : [x]));

  it('provides ApiOriginBackend as the HttpBackend on the server only', () => {
    const swap = (providers: unknown[]) =>
      flat(providers).some(
        (p) =>
          (p as { provide?: unknown }).provide === HttpBackend &&
          (p as { useExisting?: unknown }).useExisting === ApiOriginBackend,
      );
    expect(swap(config.providers)).toBe(true);
    expect(swap(appConfig.providers)).toBe(false);
  });
});
