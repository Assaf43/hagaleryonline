import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ProductBadge, ProductCard as Card } from '@hg/models';
import {
  MEMBER_GUEST_LINE_HE,
  MEMBER_PRICE_LABEL_HE,
  SAVINGS_PREFIX_HE,
  STRUCK_PRICE_SR_HE,
  Viewer,
  memberPriceView,
} from './member-price';
import { deliveryBadge, formatPrice } from '../core/format';
import { FavoriteButton } from './favorite-button';
import { ResponsiveImage } from './responsive-image';

const MAX_SWATCHES = 4;

/** Merch tag texts (spec §6.4). */
export const MERCH_TAG_HE: Record<ProductBadge, string> = { bestseller: 'רב מכר', new: 'חדש' };
/** The on-photo button (devices with a mouse). */
export const CHOOSE_OPTIONS_HE = 'לבחירת אפשרויות';

/**
 * Product card (CAT-03; design round D1b, decisions 115–117, 119): a square photo that fills its frame — the clean
 * product photo, fading to the room photo on mouse-over on devices with a mouse — with the discount tag and one merch
 * tag in its corners and the heart that saves it to favorites (CMP-01); the English model name in bold with the Hebrew
 * name under it, the price row, the savings and delivery pills and the colors. On a phone the whole card is the link.
 */
@Component({
  selector: 'hg-product-card',
  imports: [RouterLink, ResponsiveImage, FavoriteButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = product();
    @let pv = priceView();
    <article class="card">
      <div class="media">
        @if (p.image) {
          <hg-responsive-image class="photo" [image]="p.image" [sizes]="sizes()" [priority]="priority()" fit="cover" />
        }
        @if (p.hoverImage) {
          <!-- Mouse-over room photo (decision 115): a decorative duplicate, lazy, never on touch screens. -->
          <div class="hover-photo" aria-hidden="true">
            <hg-responsive-image [image]="p.hoverImage" [sizes]="sizes()" fit="cover" [decorative]="true" />
          </div>
        }
        <!-- The photo's own link (D3): the same page as the title, out of the tab order and hidden from screen readers;
             it lets the room photo show only while the pointer is over the photo. -->
        <a class="media-link" [routerLink]="['/product', p.slug]" tabindex="-1" aria-hidden="true"></a>
        <span class="corner corner-start">
          <hg-favorite-button class="on-photo" [productId]="p.id" [productName]="p.modelName" />
          <!-- Measured regular → sale: hidden when the member price wins, which strikes the sale price. -->
          @if (p.discountPercent && pv.memberLine?.kind !== 'member') {
            <span class="tag tag-discount"
              ><bdi dir="ltr" class="num">{{ p.discountPercent }}%</bdi> הנחה</span
            >
          }
        </span>
        @if (merchTag(); as tag) {
          <span class="corner corner-end">
            <span class="tag tag-merch">{{ tag }}</span>
          </span>
        }
      </div>
      <div class="body">
        <h3 class="title">
          <a [routerLink]="['/product', p.slug]">
            <bdi dir="ltr" class="model">{{ p.modelName }}</bdi>
            <span class="name">{{ p.nameHe }}</span>
          </a>
        </h3>
        <p class="price-row">
          <span class="price" [class.sale]="pv.memberLine?.kind !== 'member' && p.struckFrom">
            @if (p.hasPriceRange) {
              <span class="from">החל מ-</span>
            }
            <span class="num">{{ price(pv.main) }}</span>
          </span>
          @if (pv.struck) {
            <s class="old-price num"
              ><span class="visually-hidden">{{ struckSr }}</span
              >{{ price(pv.struck) }}</s
            >
          }
        </p>
        @if (pv.memberLine; as line) {
          <p class="member-line">
            @if (line.kind === 'guest') {
              {{ guestLine }}
              @if (p.hasPriceRange) {
                החל מ-
              }
              <bdi class="num">{{ price(line.price) }}</bdi>
            } @else {
              {{ memberLabel }}
            }
          </p>
        }
        <p class="pills">
          @if (pv.savings) {
            <span class="tag tag-savings"
              >{{ savingsPrefix }} <bdi class="num">{{ price(pv.savings) }}</bdi></span
            >
          }
          <span class="tag tag-delivery" [class.out]="p.fulfillment === 'out_of_stock'">{{ delivery() }}</span>
        </p>
        @if (p.swatches.length > 1) {
          <!-- The colours are said in text (an aria-label on a <p> is not read: audit F-08); the dots are decoration. -->
          <p class="swatches">
            <span class="visually-hidden">{{ colorsLabel() }}</span>
            @for (s of shownSwatches(); track s.code) {
              <span class="swatch" aria-hidden="true" [style.background]="s.hex" [attr.title]="s.labelHe"></span>
            }
            @if (moreSwatches()) {
              <span class="swatch more" aria-hidden="true">+{{ moreSwatches() }}</span>
            }
          </p>
        }
      </div>
      <!-- Over the bottom of the photo, after the title link in the tab order. -->
      <!-- Devices with a mouse only; a keyboard reaches it too and shows it (:focus-within). -->
      <a class="photo-button" [routerLink]="['/product', p.slug]"
        >{{ chooseLabel }}<span class="visually-hidden">: {{ p.modelName }}</span></a
      >
    </article>
  `,
  styles: `
    :host {
      display: block;
    }

    .card {
      position: relative;
      // The photo is as wide as the card: the on-photo button is placed from the card width (100cqi).
      container-type: inline-size;
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      block-size: 100%;
    }

    // Square frame filled by the photo (decision 115).
    .media {
      position: relative;
      aspect-ratio: 1 / 1;
      background: var(--color-surface-alt);
      border-radius: var(--media-radius);
      overflow: hidden;
    }

    .photo,
    .hover-photo,
    .hover-photo hg-responsive-image {
      position: absolute;
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
    }

    // Touch screens and keyboards without a mouse: the first photo only, and no request for the second one
    // (a lazy image that is not displayed is not fetched).
    .hover-photo,
    .photo-button {
      display: none;
    }

    @media (hover: hover) and (pointer: fine) {
      .hover-photo {
        display: block;
        opacity: 0;
        transition: opacity var(--duration-media) var(--ease);
      }

      // Only over the photo (or its button), not over the text under it (D3).
      .card:has(.media:hover, .photo-button:hover) .hover-photo {
        opacity: 1;
      }

      // "לבחירת אפשרויות" over the bottom of the photo, on mouse-over and when focus is inside the card.
      .photo-button {
        display: inline-flex;
        position: absolute;
        z-index: 3;
        inset-block-start: calc(100cqi - var(--space-3) - var(--photo-button-height));
        inset-inline: var(--space-3);
        justify-content: center;
        align-items: center;
        min-block-size: var(--photo-button-height);
        padding-inline: var(--photo-button-padding-inline);
        border-radius: var(--photo-button-radius);
        background: var(--photo-button-bg);
        color: var(--photo-button-fg);
        font-weight: 600;
        text-decoration: none;
        opacity: 0;
        transition: opacity var(--duration-base) var(--ease);
      }

      .card:has(.media:hover, .photo-button:hover) .photo-button,
      .card:focus-within .photo-button {
        opacity: 1;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .hover-photo,
      .photo-button {
        transition: none;
      }
    }

    // Over the photo and above the title link's cover (which comes later in the card), under the corner tags and the heart.
    .media-link {
      position: absolute;
      inset: 0;
      z-index: 1;
    }

    // Tags in the photo corners, above the links that cover the card and the photo.
    .corner {
      position: absolute;
      z-index: 2;
      inset-block-start: var(--space-3);
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      // Only the heart takes clicks; a click on a tag still opens the product.
      pointer-events: none;
    }

    .corner-start {
      inset-inline-start: var(--space-3);
      align-items: flex-start;
    }

    .corner-end {
      inset-inline-end: var(--space-3);
      align-items: flex-end;
    }

    hg-favorite-button {
      pointer-events: auto;
    }

    .body {
      display: grid;
      gap: var(--space-2);
      padding-inline: var(--space-1);
    }

    .title {
      margin: 0;

      a {
        display: grid;
        gap: 2px;
        text-decoration: none;
      }

      // The whole card is clickable through this link.
      a::after {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: var(--card-radius);
      }

      a:focus-visible {
        outline: none;
      }

      a:focus-visible::after {
        outline: var(--focus-ring-width) solid var(--color-focus-ring);
        outline-offset: calc(var(--focus-ring-offset) * 2);
      }
    }

    .model {
      font-size: var(--font-h3);
      font-weight: 800;
      letter-spacing: 0.02em;
      text-transform: uppercase;
      // Left-to-right text, but placed at the start of the right-to-left card.
      justify-self: start;
    }

    .name {
      font-size: var(--font-small);
      font-weight: 400;
      color: var(--color-text-secondary);
    }

    .price-row {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: var(--space-2);
      margin: 0;
    }

    .price {
      font-weight: 700;
      font-size: var(--font-body);
    }

    .price.sale {
      color: var(--color-sale);
    }

    .from {
      font-weight: 600;
    }

    .old-price {
      color: var(--color-text-secondary);
      font-size: var(--font-small);
    }

    .member-line {
      margin: 0;
      font-size: var(--font-small);
      color: var(--color-text-secondary);
    }

    .pills {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-1) var(--space-2);
      margin: 0;
    }

    .tag-delivery.out {
      background: var(--color-surface-alt);
      color: var(--color-text-secondary);
    }

    .swatches {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }

    .swatch {
      inline-size: var(--swatch-size);
      block-size: var(--swatch-size);
      box-shadow: inset 0 0 0 var(--swatch-ring) var(--color-surface);
    }

    .swatch.more {
      display: inline-grid;
      place-items: center;
      background: var(--color-surface);
      font-size: var(--font-caption);
      font-weight: 600;
      color: var(--color-text);
      box-shadow: none;
    }
  `,
})
export class ProductCard {
  readonly product = input.required<Card>();
  /** Above the fold: load the photo right away. */
  readonly priority = input(false);
  /** How wide the card is shown, for the photo's `sizes`. */
  readonly sizes = input('(width >= 1280px) 25vw, (width >= 768px) 33vw, 50vw');

  private readonly viewer = inject(Viewer);
  protected readonly price = formatPrice;
  protected readonly guestLine = MEMBER_GUEST_LINE_HE;
  protected readonly memberLabel = MEMBER_PRICE_LABEL_HE;
  protected readonly struckSr = STRUCK_PRICE_SR_HE;
  protected readonly savingsPrefix = SAVINGS_PREFIX_HE;
  protected readonly chooseLabel = CHOOSE_OPTIONS_HE;
  /** One merch tag: the first of the card's badges (spec §6.4). */
  protected readonly merchTag = computed(() => {
    const badge = this.product().badges?.[0];
    return badge ? MERCH_TAG_HE[badge] : null;
  });
  /** The viewer is known only in the browser, so the server render shows the guest price (CLB-03). */
  protected readonly priceView = computed(() => {
    const p = this.product();
    // `priceFrom` is the displayed (sale) price with `struckFrom` struck (decisions 118-119). A member strikes the
    // displayed price of the variant that gives the member price, not the cheapest variant's (decision 123).
    return memberPriceView(
      p.priceFrom,
      p.struckFrom,
      p.memberPriceFrom,
      this.viewer.isMember(),
      p.memberPriceFromRegular ?? p.priceFrom,
    );
  });
  protected readonly shownSwatches = computed(() => this.product().swatches.slice(0, MAX_SWATCHES));
  protected readonly moreSwatches = computed(() => Math.max(0, this.product().swatches.length - MAX_SWATCHES));
  protected readonly colorsLabel = computed(
    () =>
      `צבעים: ${this.product()
        .swatches.map((s) => s.labelHe)
        .join(', ')}`,
  );
  protected readonly delivery = computed(() => deliveryBadge(this.product().fulfillment, this.product().leadTimeDays));
}
