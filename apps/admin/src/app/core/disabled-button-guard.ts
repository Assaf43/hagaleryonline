import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, provideAppInitializer } from '@angular/core';

const DISABLED = 'button[aria-disabled="true"], [role="button"][aria-disabled="true"]';

/**
 * With `disabledInteractive` a disabled Material button stays focusable and is only aria-disabled, and Material 22
 * halts clicks on anchors only. This guard stops a click on such a button in the capture phase, before any handler,
 * and cancels its default action, so it neither runs `(click)` nor submits its form (Enter in a field fires a
 * synthetic click on the submit button, so it is covered too). Admin pass 9d-2.
 */
export function provideDisabledButtonGuard() {
  return provideAppInitializer(() => {
    const doc = inject(DOCUMENT);
    const stop = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest(DISABLED)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    doc.addEventListener('click', stop, true);
    inject(DestroyRef).onDestroy(() => doc.removeEventListener('click', stop, true));
  });
}
