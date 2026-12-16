import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideChevronLeft, LucideChevronRight, LucidePause, LucidePlay } from '@lucide/angular';
import type { BannerView, HomeHeroFallback } from '@hg/models';
import { ResponsiveImage } from '../catalog/responsive-image';
import { autoRotate } from '../core/auto-rotate';
import { SITE_NAME } from '../core/page-meta';
import { BannerImage } from './banner-image';
import { BannerLink } from './banner-link';
import { BannerVideo } from './banner-video';
import { HERO_COPY } from './home.copy';

/** Seconds between slides while the carousel plays (slow, with a visible pause: WCAG 2.2.2). */
export const HERO_INTERVAL_MS = 7000;
/** A horizontal swipe at least this long moves the carousel (touch). */
const SWIPE_PX = 40;

/**
 * The hero (decision 120): every live banner of the section, or today's static hero when none is live. One banner is a
 * still hero; several rotate as a carousel with a pause button, previous / next arrows, dots and swipe. It plays in
 * the browser only (the server shows the first slide), holds while the pointer or focus is inside, stops for good on
 * any manual move and starts paused under reduced motion. Only the current slide is visible and focusable.
 */
@Component({
  selector: 'hg-home-hero',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    ResponsiveImage,
    BannerImage,
    BannerLink,
    BannerVideo,
    LucideChevronLeft,
    LucideChevronRight,
    LucidePause,
    LucidePlay,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./home-hero.scss', './banner-overlay.scss'],
  template: `
    @let list = banners();
    @if (list.length > 1) {
      <h1 class="visually-hidden">{{ siteName }}</h1>
      <section
        class="carousel"
        aria-roledescription="קרוסלה"
        [attr.aria-label]="copy.region"
        (pointerenter)="rotation.hover(true)"
        (pointerleave)="rotation.hover(false)"
        (focusin)="rotation.focus(true)"
        (focusout)="focusOut($event)"
      >
        <div class="controls">
          <button type="button" class="icon-btn" (click)="rotation.toggle()" [attr.aria-label]="playLabel()">
            @if (rotation.playing()) {
              <svg lucidePause aria-hidden="true"></svg>
            } @else {
              <svg lucidePlay aria-hidden="true"></svg>
            }
          </button>
          <button type="button" class="icon-btn" (click)="go(-1)" [attr.aria-label]="copy.previous">
            <svg lucideChevronLeft class="flip-rtl" aria-hidden="true"></svg>
          </button>
          <ul class="dots">
            @for (b of list; track b.id; let i = $index) {
              <li>
                <button
                  type="button"
                  class="dot"
                  [class.current]="i === index()"
                  [attr.aria-current]="i === index() ? 'true' : null"
                  [attr.aria-label]="copy.slide(i + 1, list.length)"
                  (click)="show(i)"
                ></button>
              </li>
            }
          </ul>
          <button type="button" class="icon-btn" (click)="go(1)" [attr.aria-label]="copy.next">
            <svg lucideChevronRight class="flip-rtl" aria-hidden="true"></svg>
          </button>
        </div>
        <div
          class="slides"
          [attr.aria-live]="rotation.running() ? 'off' : 'polite'"
          (pointerdown)="swipeStart($event)"
          (pointerup)="swipeEnd($event)"
        >
          @for (b of list; track b.id; let i = $index) {
            <div
              class="slide"
              role="group"
              aria-roledescription="שקופית"
              [attr.aria-label]="copy.slide(i + 1, list.length)"
              [class.current]="i === index()"
              [attr.aria-hidden]="i === index() ? null : 'true'"
              [attr.inert]="i === index() ? null : ''"
            >
              <ng-container
                *ngTemplateOutlet="
                  slideTpl;
                  context: { $implicit: b, first: i === 0, heading: 'h2', active: i === index() }
                "
              />
            </div>
          }
        </div>
      </section>
    } @else if (list.length === 1) {
      <ng-container
        *ngTemplateOutlet="slideTpl; context: { $implicit: list[0], first: true, heading: 'h1', active: true }"
      />
    } @else {
      @let f = fallback();
      <section class="hero">
        <div class="hero-text">
          <h1 class="display">בית שמרגיש<br />כמו שלכם</h1>
          <p class="lead-text">ספות, כורסאות ואביזרים לסלון, עם מידות מלאות לכל דגם, כדי שתדעו בדיוק מה ייכנס הביתה.</p>
          <div class="ctas">
            @if (f.category; as c) {
              <a [routerLink]="['/category', c.slug]" class="btn btn-primary">לכל ה{{ c.nameHe }}</a>
            }
            @if (f.room; as r) {
              <a [routerLink]="['/room', r.slug]" class="btn btn-secondary">קנייה לפי חדר</a>
            }
          </div>
        </div>
        @if (f.image; as img) {
          <div class="hero-art">
            <hg-responsive-image [image]="img" sizes="(width >= 1024px) 55vw, 100vw" [priority]="true" />
          </div>
        }
      </section>
    }

    <ng-template #slideTpl let-b let-first="first" let-heading="heading" let-active="active">
      <!-- The whole banner is one link (a cover link, so the video's pause button is not inside it); no button. -->
      @if (b.overlay === 'none') {
        <section class="hero banner-hero">
          <div class="hero-text">
            @if (heading === 'h1') {
              <h1 class="display">{{ b.headlineHe }}</h1>
            } @else {
              <h2 class="display">{{ b.headlineHe }}</h2>
            }
            @if (b.sublineHe) {
              <p class="lead-text">{{ b.sublineHe }}</p>
            }
          </div>
          <div class="hero-art banner-art" [class.has-mobile]="!!b.mobileImage">
            <hg-banner-image [banner]="b" sizes="(width >= 1024px) 55vw, 100vw" [priority]="first" />
            @if (b.video; as v) {
              <hg-banner-video [video]="v" [active]="active" />
            }
          </div>
          <hg-banner-link [url]="b.linkUrl" cls="cover-link"
            ><span class="visually-hidden">{{ b.headlineHe }}</span></hg-banner-link
          >
        </section>
      } @else {
        <section
          class="hero-photo on-photo"
          [class.has-mobile]="!!b.mobileImage"
          [class.has-video]="!!b.video"
          [class.text-light]="b.overlay === 'light'"
          [class.text-dark]="b.overlay === 'dark'"
        >
          <hg-banner-image [banner]="b" sizes="100vw" [priority]="first" />
          @if (b.video; as v) {
            <hg-banner-video [video]="v" [active]="active" />
          }
          <div class="overlay">
            @if (heading === 'h1') {
              <h1 class="overlay-headline">{{ b.headlineHe }}</h1>
            } @else {
              <h2 class="overlay-headline">{{ b.headlineHe }}</h2>
            }
            @if (b.sublineHe) {
              <p class="overlay-subline">{{ b.sublineHe }}</p>
            }
          </div>
          <hg-banner-link [url]="b.linkUrl" cls="cover-link"
            ><span class="visually-hidden">{{ b.headlineHe }}</span></hg-banner-link
          >
        </section>
      }
    </ng-template>
  `,
})
export class HomeHero {
  readonly banners = input<BannerView[]>([]);
  readonly fallback = input.required<HomeHeroFallback>();

  protected readonly copy = HERO_COPY;
  protected readonly siteName = SITE_NAME;
  protected readonly index = signal(0);
  protected readonly rotation = autoRotate(() => this.step(1), HERO_INTERVAL_MS);
  protected readonly playLabel = computed(() => (this.rotation.playing() ? this.copy.pause : this.copy.play));
  private swipeX: number | null = null;

  private step(delta: number) {
    const n = this.banners().length;
    if (n > 1) this.index.update((i) => (i + delta + n) % n);
  }

  /** An arrow: a manual move stops the rotation for good. */
  protected go(delta: 1 | -1) {
    this.rotation.stop();
    this.step(delta);
  }

  protected show(i: number) {
    this.rotation.stop();
    this.index.set(i);
  }

  protected focusOut(event: FocusEvent) {
    const region = event.currentTarget as HTMLElement;
    if (!region.contains(event.relatedTarget as Node | null)) this.rotation.focus(false);
  }

  protected swipeStart(event: PointerEvent) {
    this.swipeX = event.pointerType === 'mouse' ? null : event.clientX;
  }

  /** Right-to-left page: a swipe to the right brings the next slide (it comes from the left). */
  protected swipeEnd(event: PointerEvent) {
    if (this.swipeX === null) return;
    const dx = event.clientX - this.swipeX;
    this.swipeX = null;
    if (Math.abs(dx) < SWIPE_PX) return;
    this.go(dx > 0 ? 1 : -1);
  }
}
