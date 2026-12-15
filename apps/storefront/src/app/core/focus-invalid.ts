import { afterNextRender, type Injector } from '@angular/core';

/**
 * After a failed submit, moves the focus to the form's first field marked `aria-invalid="true"` (in page order), so a
 * screen reader reads that field with its error (audit F-05, WCAG 3.3.1 / 4.1.3): the checkout, contact and order
 * status pattern for every form. Runs after the next render, once the error state is in the DOM.
 */
export function focusFirstInvalid(
  form: EventTarget | (() => Element | null) | null | undefined,
  injector: Injector,
): void {
  const find = typeof form === 'function' ? form : () => (form instanceof HTMLElement ? form : null);
  afterNextRender(() => find()?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), { injector });
}
