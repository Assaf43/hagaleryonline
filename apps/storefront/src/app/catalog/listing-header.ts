import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ListingHeaderView } from '@hg/models';
import { ResponsiveImage } from './responsive-image';

/**
 * Title block of a listing page (D4, spec §6.7). With a header photo: the title, count and intro beside a wide photo
 * (stacked on phones, photo first); with an intro only: today's compact title row and the intro under it; with nothing
 * set: today's title row. The photo is decorative (the h1 and the intro carry the meaning) and the page's main image,
 * so it loads eagerly.
 */
@Component({
  selector: 'hg-listing-header',
  imports: [NgTemplateOutlet, ResponsiveImage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let h = header();
    <ng-template #text>
      <div class="page-title">
        <h1>{{ title() }}</h1>
        @if (count(); as c) {
          <span class="count muted small">{{ c }}</span>
        }
      </div>
      @if (h?.introHe; as intro) {
        <p class="intro">{{ intro }}</p>
      }
    </ng-template>

    @if (h?.image; as image) {
      <div class="hero">
        <hg-responsive-image
          class="hero-photo"
          [image]="image"
          [decorative]="true"
          [priority]="true"
          fit="cover"
          sizes="(min-width: 1024px) 50vw, 100vw"
        />
        <div class="hero-text"><ng-container [ngTemplateOutlet]="text" /></div>
      </div>
    } @else {
      <ng-container [ngTemplateOutlet]="text" />
    }
  `,
  styles: `
    :host {
      display: block;
    }

    .page-title {
      display: flex;
      align-items: baseline;
      gap: var(--space-3);
      flex-wrap: wrap;
      padding-block-end: var(--space-2);
    }

    .intro {
      margin: 0 0 var(--space-3);
      max-inline-size: 60ch;
      color: var(--color-text-secondary);
    }

    .hero {
      display: grid;
      gap: var(--space-4);
      margin-block-end: var(--space-2);
    }

    .hero-photo {
      aspect-ratio: 16 / 9;
      overflow: hidden;
      border-radius: var(--radius-lg);
      background: var(--color-surface-alt);
    }

    @media (width >= 1024px) {
      .hero {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        align-items: center;
        gap: var(--space-7);
      }

      // Text at the inline start (right in RTL), the photo at the inline end.
      .hero-text {
        order: -1;
      }

      .intro {
        font-size: var(--font-h3);
      }
    }
  `,
})
export class ListingHeader {
  readonly title = input.required<string>();
  /** "12 מוצרים" once the list has loaded, else null. */
  readonly count = input<string | null>(null);
  readonly header = input<ListingHeaderView | null>(null);
}
