import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { QuantityStepper } from './quantity-stepper';

@Component({
  imports: [QuantityStepper],
  template: '<hg-quantity-stepper label="כמות: ALBA" [value]="value()" [max]="5" (changed)="value.set($event)" />',
})
class Host {
  readonly value = signal(1);
}

describe('QuantityStepper', () => {
  // Audit A-07: the live region read a bare number ("2"); it now says what the number is.
  it('announces the new quantity with its word, as one phrase', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const live = el.querySelector('[aria-live="polite"]')!;
    expect(live.getAttribute('aria-atomic')).toBe('true');
    expect(live.textContent!.replace(/\s+/g, ' ').trim()).toBe('כמות: 1');
    // The word is for screen readers only: the box still shows just the number.
    expect(live.querySelector('.visually-hidden')?.textContent?.trim()).toBe('כמות:');
    el.querySelectorAll<HTMLButtonElement>('button.step')[1].click();
    fixture.detectChanges();
    expect(live.textContent!.replace(/\s+/g, ' ').trim()).toBe('כמות: 2');
  });
});
