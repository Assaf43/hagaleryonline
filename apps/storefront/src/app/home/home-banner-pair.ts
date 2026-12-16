import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { BannerView } from '@hg/models';
import { BannerImage } from './banner-image';
import { BannerLink } from './banner-link';
import { BannerVideo } from './banner-video';

/** One or two banners side by side (one: full width). The whole card is the link (no button); the text sits under the photo or on it (overlay, D3); a banner video plays over its photo. */
@Component({
  selector: 'hg-home-banner-pair',
  imports: [BannerImage, BannerLink, BannerVideo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./banner-overlay.scss'],
  template: `
    <section class="section" [attr.aria-labelledby]="titleHe() ? headingId() : null">
      @if (titleHe()) {
        <div class="section-head">
          <h2 [id]="headingId()">{{ titleHe() }}</h2>
        </div>
      }
      <ul class="pair" [class.single]="banners().length === 1">
        @for (b of banners(); track b.id) {
          <!-- The whole card is one link (a cover link, so a video's pause button is not inside it); no button. -->
          <li class="card">
            @if (b.overlay === 'none') {
              <span class="media" [class.has-video]="!!b.video">
                <hg-banner-image [banner]="b" [sizes]="sizes()" />
                @if (b.video; as v) {
                  <hg-banner-video [video]="v" />
                }
              </span>
              <span class="text">
                <strong class="headline">{{ b.headlineHe }}</strong>
                @if (b.sublineHe) {
                  <span class="subline">{{ b.sublineHe }}</span>
                }
              </span>
            } @else {
              <span
                class="media on-photo"
                [class.has-video]="!!b.video"
                [class.text-light]="b.overlay === 'light'"
                [class.text-dark]="b.overlay === 'dark'"
              >
                <hg-banner-image [banner]="b" [sizes]="sizes()" />
                @if (b.video; as v) {
                  <hg-banner-video [video]="v" />
                }
                <span class="overlay">
                  <strong class="overlay-headline">{{ b.headlineHe }}</strong>
                  @if (b.sublineHe) {
                    <span class="overlay-subline">{{ b.sublineHe }}</span>
                  }
                </span>
              </span>
            }
            <hg-banner-link [url]="b.linkUrl" cls="cover-link"
              ><span class="visually-hidden">{{ b.headlineHe }}</span></hg-banner-link
            >
          </li>
        }
      </ul>
    </section>
  `,
  styles: `
    :host {
      display: contents;
    }

    .pair {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: var(--space-4);
    }

    .card {
      position: relative;
      display: grid;
      gap: var(--space-3);
    }

    .media {
      position: relative;
      display: block;
      aspect-ratio: 4 / 3;
      background: var(--color-surface-alt);
      border-radius: var(--media-radius);
      overflow: hidden;
    }

    .text {
      display: grid;
      gap: var(--space-2);
      justify-items: start;
    }

    .headline {
      font-size: var(--font-h3);
    }

    .subline {
      color: var(--color-text-secondary);
    }

    @media (width >= 768px) {
      .pair:not(.single) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .single .media {
        aspect-ratio: 21 / 9;
      }
    }

    // A video banner (D3 rule): the video and its photo are 16:9, shown whole on every screen.
    .pair .media.has-video {
      aspect-ratio: 16 / 9;
    }
  `,
})
export class HomeBannerPair {
  readonly banners = input.required<BannerView[]>();
  protected readonly sizes = computed(() => (this.banners().length === 1 ? '100vw' : '(width >= 768px) 50vw, 100vw'));
  readonly titleHe = input<string | null>(null);
  readonly headingId = input('banner-pair');
}
