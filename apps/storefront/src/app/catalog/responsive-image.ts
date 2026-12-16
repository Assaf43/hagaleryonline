import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ImageRef } from '@hg/models';

/**
 * A product photo (NFR-02): AVIF first, then WebP, in the sizes made on upload, loaded lazily
 * unless it is above the fold. Dev placeholders (SVG) have a single URL.
 */
@Component({
  selector: 'hg-responsive-image',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.fit-cover]': "fit() === 'cover'" },
  template: `
    @let img = image();
    <picture>
      @if (img.avifSrcset) {
        <source type="image/avif" [attr.srcset]="img.avifSrcset" [attr.sizes]="sizes()" />
      }
      @if (img.srcset) {
        <source type="image/webp" [attr.srcset]="img.srcset" [attr.sizes]="sizes()" />
      }
      <img
        [src]="img.url"
        [alt]="decorative() ? '' : img.altHe"
        [class.cover]="fit() === 'cover'"
        [attr.width]="img.width ?? null"
        [attr.height]="img.height ?? null"
        [attr.loading]="priority() ? 'eager' : 'lazy'"
        [attr.fetchpriority]="priority() ? 'high' : null"
        decoding="async"
      />
    </picture>
  `,
  styles: `
    :host,
    picture {
      display: block;
    }

    img {
      inline-size: 100%;
      block-size: 100%;
      object-fit: contain;
    }

    img.cover {
      object-fit: cover;
    }

    // A cover photo fills its host's height too (the host is sized by the card's square frame).
    :host(.fit-cover),
    :host(.fit-cover) picture {
      block-size: 100%;
    }
  `,
})
export class ResponsiveImage {
  readonly image = input.required<ImageRef>();
  /** The `sizes` attribute: how wide the photo is shown. */
  readonly sizes = input('100vw');
  readonly priority = input(false);
  /** `cover` fills the frame (product cards, decision 115); `contain` shows the whole photo. */
  readonly fit = input<'contain' | 'cover'>('contain');
  /** A decorative duplicate (the card's mouse-over photo): empty alt text. */
  readonly decorative = input(false);
}
