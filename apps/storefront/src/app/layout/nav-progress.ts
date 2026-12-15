import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';

/** Waits shorter than this show nothing: most navigations finish first and a flash of a bar is noise. */
export const NAV_PROGRESS_DELAY_MS = 300;

/**
 * A thin bar at the top of the window while the next page's data is on its way (Task 5): the old page stays on
 * screen, so a slow answer needs a sign that the click was taken. Decorative (`aria-hidden`); screen readers hear the
 * new page through the focus on its h1. No animation under `prefers-reduced-motion`.
 */
@Component({
  selector: 'hg-nav-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="nav-bar" aria-hidden="true" [class.on]="visible()"></div>`,
  styles: `
    .nav-bar {
      position: fixed;
      inset-block-start: 0;
      inset-inline: 0;
      z-index: 60;
      block-size: var(--space-1);
      background: var(--color-text);
      transform-origin: inline-start;
      transform: scaleX(0);
      opacity: 0;
    }

    .nav-bar.on {
      opacity: 1;
      animation: grow 8s var(--ease) forwards;
    }

    @keyframes grow {
      from {
        transform: scaleX(0.1);
      }

      to {
        transform: scaleX(0.9);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .nav-bar.on {
        animation: none;
        transform: scaleX(1);
        opacity: 0.6;
      }
    }
  `,
})
export class NavProgress {
  protected readonly visible = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const destroyRef = inject(DestroyRef);
    inject(Router)
      .events.pipe(takeUntilDestroyed(destroyRef))
      .subscribe((e) => {
        if (e instanceof NavigationStart) {
          clearTimeout(this.timer);
          this.timer = setTimeout(() => this.visible.set(true), NAV_PROGRESS_DELAY_MS);
        } else if (e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) {
          clearTimeout(this.timer);
          this.visible.set(false);
        }
      });
    destroyRef.onDestroy(() => clearTimeout(this.timer));
  }
}
