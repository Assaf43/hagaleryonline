import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ProductCard as Card } from '@hg/models';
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

/**
 * Product card for grids (CAT-03, decision 63): a large photo on light gray with delivery and sale
 * badges on it (under the heart that saves it to favorites, CMP-01), the English model name in bold with the Hebrew name under it, price and colors.
 */
@Component({
  selector: 'hg-product-card',
  imports: [RouterLink, ResponsiveImage, FavoriteButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = product();
    <article class="card">
      <div class="media">
        @if (p.image) {
          <hg-responsive-image [image]="p.image" [sizes]="sizes()" [priority]="priority()" />
        }
        <span class="corner">
          <hg-favorite-button class="on-photo" [productId]="p.id" [productName]="p.modelName" />
          <span class="badge badge-delivery" [class.out]="p.fulfillment === 'out_of_stock'">{{ delivery() }}</span>
          <!-- Measured regular → sale: hidden when the member price wins, which strikes the sale price. -->
          @if (p.discountPercent && priceView().memberLine?.kind !== 'member') {
            <span class="badge badge-dark"
              >מבצע <bdi dir="ltr" class="num">-{{ p.discountPercent }}%</bdi></span
            >
          }
          @if (p.isNew) {
            <span class="badge badge-dark">חדש</span>
          }
        </span>
      </div>
      <div class="body">
        <h3 class="title">
          <a [routerLink]="['/product', p.slug]">
            <bdi dir="ltr" class="model">{{ p.modelName }}</bdi>
            <span class="name">{{ p.nameHe }}</span>
          </a>
        </h3>
        @let pv = priceView();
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
          @if (pv.savings) {
            <span class="savings"
              >{{ savingsPrefix }} <bdi class="num">{{ price(pv.savings) }}</bdi></span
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
    </article>
  `,
  styles: `
    :host {
      display: block;
    }

    .card {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      block-size: 100%;
    }

    .media {
      position: relative;
      aspect-ratio: 1 / 1;
      background: var(--color-surface-alt);
      border-radius: var(--media-radius);
      overflow: hidden;
      display: grid;
      place-items: center;
    }

    hg-responsive-image {
      inline-size: 88%;
      block-size: 88%;
      transition: transform var(--duration-slow) var(--ease);
    }

    .card:hover hg-responsive-image {
      transform: scale(1.04);
    }

    // Heart and badges in the start corner of the photo, above the link that covers the whole card.
    .corner {
      position: absolute;
      z-index: 1;
      inset-block-start: var(--space-3);
      inset-inline-start: var(--space-3);
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-1);
      // Only the heart takes clicks; a click on a badge still opens the product.
      pointer-events: none;
    }

    hg-favorite-button {
      pointer-events: auto;
    }

    .badge-delivery {
      background: var(--color-surface);
      color: var(--color-text);
      border: var(--border-width) solid var(--color-border);
    }

    .badge-delivery.out {
      color: var(--color-text-secondary);
    }

    .badge-dark {
      background: var(--color-text);
      color: var(--color-bg);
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

    .savings {
      font-size: var(--font-small);
      font-weight: 600;
    }

    .member-line {
      margin: 0;
      font-size: var(--font-small);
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
