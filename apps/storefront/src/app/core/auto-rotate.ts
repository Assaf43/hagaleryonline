import { DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';

/** The rotation state of a carousel or the announcement bar (design round D3, WCAG 2.2.2). */
export interface AutoRotate {
  /** True while the timer is allowed to move on (the visitor has not paused it and motion is not reduced). */
  readonly playing: () => boolean;
  /** True while it actually moves on: playing, and neither the pointer nor the focus is inside. */
  readonly running: () => boolean;
  /** The pause / play button: stops or restarts the timer. */
  toggle(): void;
  /** Any manual move (an arrow, a dot, a swipe) stops the timer for good. */
  stop(): void;
  /** Pointer over the region, focus inside it: holds the timer while true. */
  hover(on: boolean): void;
  focus(on: boolean): void;
}

/**
 * A timer that calls `advance` every `intervalMs`, only in the browser (the server render shows the first item and
 * nothing moves before hydration), paused from the start when the visitor prefers reduced motion, held while the pointer or the
 * focus is inside, stopped by the pause button or a manual move. Call in an injection context.
 */
export function autoRotate(advance: () => void, intervalMs: number): AutoRotate {
  const playing = signal(false);
  const hovered = signal(false);
  const focused = signal(false);
  const running = computed(() => playing() && !hovered() && !focused());
  let timer: ReturnType<typeof setInterval> | null = null;

  afterNextRender(() => {
    // Reduced motion: it starts paused; the visitor may still press play.
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    playing.set(!reduced);
    timer = setInterval(() => {
      if (running()) advance();
    }, intervalMs);
  });
  inject(DestroyRef).onDestroy(() => {
    if (timer !== null) clearInterval(timer);
  });

  return {
    playing,
    running,
    toggle: () => playing.update((p) => !p),
    stop: () => playing.set(false),
    hover: (on) => hovered.set(on),
    focus: (on) => focused.set(on),
  };
}
