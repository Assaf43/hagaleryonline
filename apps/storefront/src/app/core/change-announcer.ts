import { type Injector, type Signal, effect, signal } from '@angular/core';

/**
 * Text for a polite live region that speaks only when a value changes (A-03: a new price after a size pick, a new
 * cart subtotal or checkout total). The first non-empty value, what the page loaded with, stays silent; each later
 * change is returned once. An empty source means "not known yet".
 */
export function changedText(source: () => string, injector: Injector): Signal<string> {
  const out = signal('');
  let last: string | null = null;
  effect(
    () => {
      const value = source();
      if (!value) return;
      if (last !== null && value !== last) out.set(value);
      last = value;
    },
    { injector },
  );
  return out.asReadonly();
}
