import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { changedText } from '../core/change-announcer';
import { DiscountAmount } from '../core/discount-amount';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { CartStore } from '../core/cart.store';
import { deliveryEstimateText, formatPrice } from '../core/format';
import {
  MEMBER_JOIN_LINK_HE,
  MEMBER_PRICE_LABEL_HE,
  MEMBER_SAVINGS_HINT_HE,
  REGULAR_PRICE_SR_HE,
  STRUCK_PRICE_SR_HE,
} from '../catalog/member-price';
import { isSaleLine, struckUnitPrice } from './cart-line-price';
import { PageMeta } from '../core/page-meta';
import { QuantityStepper } from '../catalog/quantity-stepper';
import { ResponsiveImage } from '../catalog/responsive-image';
import { CouponField } from './coupon-field';

/**
 * "סל הקניות" (CRT-01–04): lines with a quantity stepper and removal, the server's notices, the
 * delivery estimate, the subtotal, the discount and the coupon field (CRT-03), and the way on to checkout. The cart belongs to a cookie, so the server
 * render shows only the heading; the cart loads after hydration.
 */
@Component({
  selector: 'hg-cart-page',
  imports: [DiscountAmount, RouterLink, CouponField, QuantityStepper, ResponsiveImage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cart.page.html',
  styleUrl: './cart.page.scss',
})
export class CartPage {
  protected readonly cart = inject(CartStore);

  protected readonly loading = computed(() => this.cart.view() === null && !this.cart.loadFailed());
  protected readonly failed = computed(() => this.cart.view() === null && this.cart.loadFailed());
  protected readonly lines = computed(() => this.cart.view()?.lines ?? []);
  /** Coupon notices show by the coupon field. */
  protected readonly notices = computed(() => (this.cart.view()?.notices ?? []).filter((n) => n.kind !== 'coupon'));
  protected readonly canCheckout = computed(() => (this.cart.view()?.itemCount ?? 0) > 0);
  protected readonly estimate = computed(() => {
    const e = this.cart.view()?.deliveryEstimate;
    return e ? deliveryEstimateText(e.leadTimeDays) : '';
  });
  protected readonly price = formatPrice;
  /** A-03: a quantity change or removal that changes the subtotal is spoken. */
  protected readonly subtotalChange = changedText(() => {
    const v = this.cart.view();
    return v && v.itemCount > 0 ? `סכום ביניים: ${formatPrice(v.subtotal)}` : '';
  }, inject(Injector));
  protected readonly memberLabel = MEMBER_PRICE_LABEL_HE;
  protected readonly regularSr = REGULAR_PRICE_SR_HE;
  protected readonly struckSr = STRUCK_PRICE_SR_HE;
  protected readonly struck = struckUnitPrice;
  protected readonly isSale = isSaleLine;
  protected readonly hintPrefix = MEMBER_SAVINGS_HINT_HE;
  protected readonly joinLink = MEMBER_JOIN_LINK_HE;
  /** The line being changed (its controls ignore clicks meanwhile). */
  protected readonly busy = signal<number | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly error = signal('');

  constructor() {
    inject(PageMeta).set({ title: 'סל הקניות', description: 'המוצרים בסל שלכם', path: '/cart', noindex: true });
    afterNextRender(() => void this.cart.load());
  }

  protected retry(): void {
    void this.cart.load();
  }

  protected setQuantity(variantId: number, quantity: number): Promise<void> {
    return this.change(() => this.cart.setQuantity(variantId, quantity), variantId);
  }

  /**
   * The removed line takes its "הסרה" button with it, so the focus moves to the line that took its place (or the one
   * before it), else to the page title once the cart is empty; never back to the top of the document.
   */
  protected async remove(variantId: number): Promise<void> {
    const index = this.lines().findIndex((l) => l.variantId === variantId);
    await this.change(() => this.cart.remove(variantId), variantId);
    if (this.lines().some((l) => l.variantId === variantId)) return; // the removal failed
    afterNextRender(
      () => {
        const host = this.host.nativeElement;
        const links = host.querySelectorAll<HTMLElement>('ul.lines a.model');
        const target = links[Math.min(index, links.length - 1)] ?? host.querySelector<HTMLElement>('h1');
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  private async change(call: () => Promise<unknown>, variantId: number): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(variantId);
    this.error.set('');
    try {
      await call();
    } catch (error) {
      this.error.set('לא הצלחנו לעדכן את הסל. נסו שוב.');
      // The cart expired (404) or the line can no longer be changed (409): show what the server has now.
      if (error instanceof HttpErrorResponse && (error.status === 404 || error.status === 409)) void this.cart.load();
    } finally {
      this.busy.set(null);
    }
  }
}
