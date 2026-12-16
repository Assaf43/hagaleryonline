import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { LucideChevronLeft, LucideChevronRight, LucidePause, LucidePlay } from '@lucide/angular';
import { autoRotate } from '../core/auto-rotate';
import { SiteContentStore } from './site-content.store';

/** Seconds between messages while the bar rotates (WCAG 2.2.2: a pause button stops it). */
export const ANNOUNCEMENT_INTERVAL_MS = 6000;

const COPY = {
  region: 'הודעות',
  previous: 'ההודעה הקודמת',
  next: 'ההודעה הבאה',
  pause: 'עצירת החלפת ההודעות',
  play: 'הפעלת החלפת ההודעות',
  details: 'לפרטים',
} as const;

/**
 * The announcement bar above the header (NAV-04, D3): every live announcement in turn, one at a time. With several, it
 * moves on every few seconds in the browser, holds while the pointer or focus is inside, and has previous / next arrows
 * and a pause button; reduced motion starts it paused. It cannot be closed (decision 119).
 */
@Component({
  selector: 'hg-announcement-bar',
  imports: [LucideChevronLeft, LucideChevronRight, LucidePause, LucidePlay],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let list = store.announcements();
    @if (current(); as a) {
      <div
        class="bar"
        role="region"
        [attr.aria-label]="copy.region"
        (pointerenter)="rotation.hover(true)"
        (pointerleave)="rotation.hover(false)"
        (focusin)="rotation.focus(true)"
        (focusout)="focusOut($event)"
      >
        <div class="container row">
          @if (list.length > 1) {
            <button type="button" class="ctl" (click)="go(-1)" [attr.aria-label]="copy.previous">
              <svg lucideChevronLeft class="flip-rtl" aria-hidden="true"></svg>
            </button>
          }
          <p [attr.aria-live]="list.length > 1 && !rotation.running() ? 'polite' : null">
            {{ a.textHe }}
            @if (a.linkUrl) {
              <a [href]="a.linkUrl">{{ a.linkLabelHe || copy.details }}</a>
            }
          </p>
          @if (list.length > 1) {
            <button type="button" class="ctl" (click)="go(1)" [attr.aria-label]="copy.next">
              <svg lucideChevronRight class="flip-rtl" aria-hidden="true"></svg>
            </button>
            <button type="button" class="ctl pause" (click)="rotation.toggle()" [attr.aria-label]="playLabel()">
              @if (rotation.playing()) {
                <svg lucidePause aria-hidden="true"></svg>
              } @else {
                <svg lucidePlay aria-hidden="true"></svg>
              }
            </button>
          }
        </div>
      </div>
    }
  `,
  styles: `
    .bar {
      background: var(--color-accent);
      color: var(--color-on-accent);
      font-size: var(--font-small);
    }

    .row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--space-2);
      position: relative;
      padding-block: var(--space-1);
      padding-inline: var(--space-7);
      min-block-size: var(--control-height-sm);
    }

    p {
      margin: 0;
      text-align: center;
    }

    a {
      color: inherit;
      text-decoration: underline;
      margin-inline-start: var(--space-2);
    }

    .ctl {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      min-inline-size: var(--control-height-sm);
      min-block-size: var(--control-height-sm);
      padding: 0;
      background: transparent;
      color: inherit;
      border: 0;
      border-radius: var(--radius-pill);
      cursor: pointer;

      svg {
        inline-size: var(--icon-size-sm);
        block-size: var(--icon-size-sm);
      }
    }

    .ctl:focus-visible,
    a:focus-visible {
      outline: var(--focus-ring-width) solid currentcolor;
      outline-offset: var(--focus-ring-offset);
    }

    .pause {
      position: absolute;
      inset-inline-end: 0;
    }
  `,
})
export class AnnouncementBar {
  protected readonly store = inject(SiteContentStore);
  protected readonly copy = COPY;
  private readonly index = signal(0);
  protected readonly rotation = autoRotate(() => this.step(1), ANNOUNCEMENT_INTERVAL_MS);
  protected readonly playLabel = computed(() => (this.rotation.playing() ? COPY.pause : COPY.play));
  protected readonly current = computed(() => {
    const list = this.store.announcements();
    return list.length ? list[this.index() % list.length] : null;
  });

  constructor() {
    // A new list (another load) starts from its first message.
    effect(() => {
      this.store.announcements();
      this.index.set(0);
    });
  }

  private step(delta: number) {
    const n = this.store.announcements().length;
    if (n > 1) this.index.update((i) => (i + delta + n) % n);
  }

  /** An arrow: a manual move stops the rotation for good. */
  protected go(delta: 1 | -1) {
    this.rotation.stop();
    this.step(delta);
  }

  protected focusOut(event: FocusEvent) {
    const region = event.currentTarget as HTMLElement;
    if (!region.contains(event.relatedTarget as Node | null)) this.rotation.focus(false);
  }
}
