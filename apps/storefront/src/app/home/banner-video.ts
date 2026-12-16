import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  afterNextRender,
  effect,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { LucidePause, LucidePlay } from '@lucide/angular';
import type { VideoRef } from '@hg/models';
import { VIDEO_COPY } from './home.copy';

/**
 * A banner video (D3 follow-up): a muted loop over the banner photo, which stays underneath as the poster. It exists in
 * the browser only (the server render and the first paint show the photo, so the photo is the LCP) and never under
 * reduced motion; it fades in once it plays. A pause button sits in the top corner (WCAG 2.2.2); it lives outside any
 * link, so the banner's link is a separate cover link. `active` false (a hidden carousel slide) pauses it too.
 * The host is `display: contents`: the video and the button are placed in the banner's photo box.
 */
@Component({
  selector: 'hg-banner-video',
  imports: [LucidePause, LucidePlay],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (enabled()) {
      <video
        #player
        [src]="video().url"
        [class.shown]="started()"
        muted
        loop
        playsinline
        preload="auto"
        aria-hidden="true"
        tabindex="-1"
        (playing)="started.set(true)"
      ></video>
      <button
        type="button"
        class="toggle"
        [attr.aria-label]="paused() ? copy.play : copy.pause"
        (click)="paused.set(!paused())"
      >
        @if (paused()) {
          <svg lucidePlay aria-hidden="true"></svg>
        } @else {
          <svg lucidePause aria-hidden="true"></svg>
        }
      </button>
    }
  `,
  styles: `
    :host {
      display: contents;
    }

    video {
      position: absolute;
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
      opacity: 0;
      transition: opacity var(--duration-media) var(--ease);
      pointer-events: none;
    }

    video.shown {
      opacity: 1;
    }

    .toggle {
      position: absolute;
      inset-block-start: var(--space-3);
      inset-inline-end: var(--space-3);
      z-index: 2;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      inline-size: var(--icon-button-size);
      block-size: var(--icon-button-size);
      border-radius: var(--radius-pill);
      border: none;
      background: var(--color-surface);
      color: var(--color-text);

      svg {
        inline-size: var(--icon-size-ui);
        block-size: var(--icon-size-ui);
      }
    }

    .toggle:focus-visible {
      outline: var(--focus-ring-width) solid var(--color-focus-ring);
      outline-offset: var(--focus-ring-offset);
    }
  `,
})
export class BannerVideo {
  readonly video = input.required<VideoRef>();
  /** False while the banner is a hidden carousel slide. */
  readonly active = input(true);

  protected readonly copy = VIDEO_COPY;
  protected readonly enabled = signal(false);
  protected readonly started = signal(false);
  protected readonly paused = signal(false);
  private readonly player = viewChild<ElementRef<HTMLVideoElement>>('player');

  constructor() {
    afterNextRender(() => {
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.enabled.set(!reduced);
    });
    effect(() => {
      const el = this.player()?.nativeElement;
      if (!el) return;
      // Angular sets `muted` as an attribute only; autoplay needs the property.
      el.muted = true;
      if (this.active() && !this.paused()) {
        // A browser that refuses autoplay (data saver) leaves the photo and shows the play button.
        el.play()?.catch(() => this.paused.set(true));
      } else el.pause();
    });
  }
}
