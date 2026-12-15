import { ChangeDetectionStrategy, Component, Injector, computed, inject, input } from '@angular/core';
import { changedText } from '../core/change-announcer';
import type { VariantDetail } from '@hg/models';
import { formatPrice } from '../core/format';
import {
  MEMBER_PRICE_LABEL_HE,
  REGULAR_PRICE_SR_HE,
  SAVINGS_PREFIX_HE,
  STRUCK_PRICE_SR_HE,
  Viewer,
  variantPriceView,
} from './member-price';

/**
 * Price of the chosen variant (PRD-02, decisions 118-119): the displayed (sale) price in red, the old price struck
 * through, "-N%" badge and "חוסכים X ₪". VAT included.
 */
@Component({
  selector: 'hg-price-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let pv = view();
    <p class="row">
      <span class="price-now num" [class.sale]="onSale() && pv.memberLine?.kind !== 'member'">{{
        money(pv.main)
      }}</span>
      @if (pv.struck) {
        <s class="old num"
          ><span class="visually-hidden">{{ pv.memberLine?.kind === 'member' ? regularSr : struckSr }}</span
          >{{ money(pv.struck) }}</s
        >
      }
      @if (pv.savings) {
        <span class="savings"
          >{{ savingsPrefix }} <bdi class="num">{{ money(pv.savings) }}</bdi></span
        >
      }
      @if (onSale()) {
        <span class="badge badge-sale"
          ><bdi dir="ltr" class="num">-{{ discount() }}%</bdi></span
        >
      }
    </p>
    @if (pv.memberLine?.kind === 'member') {
      <p class="member-label">{{ memberLabel }}</p>
    }
    <p class="vat">המחיר כולל מע״מ</p>
    <p class="visually-hidden" aria-live="polite">{{ priceChange() }}</p>
  `,
  styles: `
    :host {
      display: block;
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
      margin: 0;
    }

    .price-now {
      font-size: var(--font-price);
      font-weight: 700;
    }

    .price-now.sale {
      color: var(--color-sale);
    }

    .old {
      color: var(--color-text-secondary);
    }

    .savings {
      font-size: var(--font-small);
      font-weight: 600;
    }

    .member-label {
      margin: var(--space-1) 0 0;
      font-size: var(--font-small);
      font-weight: 600;
    }

    .vat {
      margin: var(--space-1) 0 0;
      font-size: var(--font-caption);
      color: var(--color-text-secondary);
    }
  `,
})
export class PriceBlock {
  readonly variant = input.required<VariantDetail>();

  /** A struck price from the server (a live sale or a higher compare-at price). */
  protected readonly onSale = computed(() => this.variant().salePrice.struck !== null);
  private readonly viewer = inject(Viewer);
  protected readonly money = formatPrice;
  protected readonly memberLabel = MEMBER_PRICE_LABEL_HE;
  protected readonly regularSr = REGULAR_PRICE_SR_HE;
  protected readonly struckSr = STRUCK_PRICE_SR_HE;
  protected readonly savingsPrefix = SAVINGS_PREFIX_HE;
  /** The viewer is known only in the browser, so the server render shows the guest price (CLB-03). */
  protected readonly view = computed(() => variantPriceView(this.variant(), this.viewer.isMember()));
  /** A-03: a size or colour pick that changes the price is spoken; the price the page loaded with is not. */
  protected readonly priceChange = changedText(() => `מחיר: ${formatPrice(this.view().main)}`, inject(Injector));
  protected readonly discount = computed(() => this.variant().salePrice.percent ?? 0);
}
