import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { CartStore } from '../core/cart.store';
import { cartLine, cartView } from '../core/cart.testing';
import { PageMeta } from '../core/page-meta';
import { CartPage } from './cart.page';

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('CartPage', () => {
  let fixture: ComponentFixture<CartPage>;
  let http: HttpTestingController;
  let store: CartStore;
  let metaSet: ReturnType<typeof vi.spyOn>;
  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent ?? '';

  async function setup(view: ReturnType<typeof cartView> | 'fail' | null = cartView([cartLine(1, 2, 150000)])) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(CartStore);
    metaSet = vi.spyOn(TestBed.inject(PageMeta), 'set');
    fixture = TestBed.createComponent(CartPage);
    fixture.detectChanges();
    if (view !== null) {
      const req = http.expectOne('/api/cart');
      if (view === 'fail') req.flush({}, { status: 500, statusText: 'Server Error' });
      else req.flush(view);
    }
    await fixture.whenStable();
    await settle();
    fixture.detectChanges();
  }

  it('shows a guest the club savings hint with a sign-in link back to the cart', async () => {
    const view = cartView([cartLine(1, 1, 100000)]);
    view.memberSavings = 15000;
    await setup(view);
    expect(text()).toContain('חברי מועדון היו חוסכים 150 ₪');
    const a = el().querySelector<HTMLAnchorElement>('.member-hint a')!;
    expect(a.getAttribute('href')).toBe('/account?next=%2Fcart');
  });

  it('shows no hint when nothing would be saved', async () => {
    await setup();
    expect(el().querySelector('.member-hint')).toBeNull();
  });

  it('labels a line charged at its member price', async () => {
    const view = cartView([cartLine(1, 1, 90000)]);
    view.lines[0].atMemberPrice = true;
    view.lines[0].memberPrice = 90000;
    view.pricing = 'member';
    await setup(view);
    expect(el().querySelector('.unit')?.textContent).toContain('מחיר מועדון');
    expect(el().querySelector('.unit .sale')).toBeNull();
  });

  it('a line at a sale price shows the sale unit price in red and its struck unit price (decision 118)', async () => {
    const view = cartView([cartLine(1, 2, 350000)]);
    Object.assign(view.lines[0], { struckUnitPrice: 500000, atSalePrice: true });
    await setup(view);
    const unit = el().querySelector('.unit')!;
    expect(unit.querySelector('.num.sale')?.textContent).toContain('3,500');
    const old = unit.querySelector('s.old')!;
    expect(old.classList.contains('num')).toBe(true);
    expect(old.querySelector('.visually-hidden')?.textContent).toBe('במקום ');
    expect(old.textContent).toContain('5,000');
  });

  it('a member line strikes the guest price it beats, read as "במקום" (it may be a sale price)', async () => {
    const view = cartView([cartLine(1, 1, 300000)]);
    Object.assign(view.lines[0], { struckUnitPrice: 350000, atMemberPrice: true, memberPrice: 300000 });
    view.pricing = 'member';
    await setup(view);
    const unit = el().querySelector('.unit')!;
    expect(unit.querySelector('.sale')).toBeNull();
    expect(unit.querySelector('s.old')?.textContent).toContain('3,500');
    expect(unit.querySelector('s.old .visually-hidden')?.textContent).toBe('במקום ');
    expect(unit.textContent).toContain('מחיר מועדון');
  });

  it('a regular line strikes nothing', async () => {
    await setup();
    expect(el().querySelector('.unit s')).toBeNull();
    expect(el().querySelector('.unit .sale')).toBeNull();
  });

  it('sets a noindex title', async () => {
    await setup();
    expect(metaSet).toHaveBeenCalledWith({
      title: 'סל הקניות',
      description: 'המוצרים בסל שלכם',
      path: '/cart',
      noindex: true,
    });
  });

  it('shows "טוען…" until the cart arrives', async () => {
    await setup(null);
    expect(text()).toContain('טוען…');
  });

  it('shows a retry when the load fails', async () => {
    await setup('fail');
    expect(text()).toContain('לא הצלחנו לטעון את הסל.');
    el().querySelector<HTMLButtonElement>('button.retry')!.click();
    http.expectOne('/api/cart').flush(cartView([cartLine(1, 1)]));
    await settle();
    fixture.detectChanges();
    expect(text()).not.toContain('לא הצלחנו לטעון את הסל.');
    expect(el().querySelectorAll('li.line').length).toBe(1);
  });

  it('renders lines, delivery estimate and subtotal', async () => {
    const view = cartView([cartLine(1, 2, 150000), cartLine(2, 1, 99000)]);
    // The server strikes the compare-at price (struckUnitPrice) when there is no sale.
    Object.assign(view.lines[1], { compareAtPrice: 120000, struckUnitPrice: 120000 });
    await setup(view);
    expect(el().querySelectorAll('li.line').length).toBe(2);
    expect(text()).toContain('MODEL1');
    expect(text()).toContain('מוצר 1');
    expect(text()).toContain('בז׳ · 280 ס״מ');
    expect(text()).toContain('3,000 ₪');
    expect(el().querySelector('s')?.textContent).toContain('1,200 ₪');
    expect(text()).toContain('זמן אספקה משוער: עד 14 ימי עסקים');
    expect(el().querySelector('.subtotal')?.textContent).toContain('3,990 ₪');
    expect(el().querySelector('a.checkout')?.getAttribute('href')).toBe('/checkout');
  });

  it('changes the quantity through the store', async () => {
    await setup();
    const spy = vi.spyOn(store, 'setQuantity');
    el().querySelector<HTMLButtonElement>('button[aria-label="הגדלת הכמות"]')!.click();
    expect(spy).toHaveBeenCalledWith(1, 3);
    http.expectOne({ method: 'PATCH', url: '/api/cart/items/1' }).flush(cartView([cartLine(1, 3, 150000)]));
    await settle();
    fixture.detectChanges();
    expect(el().querySelector('.subtotal')?.textContent).toContain('4,500 ₪');
  });

  it('speaks the new subtotal after a quantity change, not the first one (A-03)', async () => {
    await setup();
    const live = () => el().querySelector('.subtotal-live[aria-live="polite"]')!;
    expect(live().textContent?.trim()).toBe('');
    el().querySelector<HTMLButtonElement>('button[aria-label="הגדלת הכמות"]')!.click();
    http.expectOne({ method: 'PATCH', url: '/api/cart/items/1' }).flush(cartView([cartLine(1, 3, 150000)]));
    await settle();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(live().textContent?.trim()).toBe('סכום ביניים: 4,500 ₪');
  });

  it('does not step past the line limit', async () => {
    const view = cartView([cartLine(1, 2)]);
    view.lines[0].maxQuantity = 2;
    await setup(view);
    const spy = vi.spyOn(store, 'setQuantity');
    el().querySelector<HTMLButtonElement>('button[aria-label="הגדלת הכמות"]')!.click();
    expect(spy).not.toHaveBeenCalled();
  });

  it('after "הסרה" the focus goes to the line that took its place, or to the title once empty', async () => {
    await setup(cartView([cartLine(1, 1), cartLine(2, 1)]));
    document.body.append(el());
    el().querySelector<HTMLButtonElement>('button.remove')!.click();
    http.expectOne({ method: 'DELETE', url: '/api/cart/items/1' }).flush(cartView([cartLine(2, 1)]));
    await settle();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el().querySelector('ul.lines a.model'));
    el().querySelector<HTMLButtonElement>('button.remove')!.click();
    http.expectOne({ method: 'DELETE', url: '/api/cart/items/2' }).flush(cartView([]));
    await settle();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el().querySelector('h1'));
    el().remove();
  });

  it('removes a line with "הסרה"', async () => {
    await setup(cartView([cartLine(1, 1), cartLine(2, 1)]));
    const spy = vi.spyOn(store, 'remove');
    el().querySelector<HTMLButtonElement>('button.remove')!.click();
    expect(spy).toHaveBeenCalledWith(1);
    http.expectOne({ method: 'DELETE', url: '/api/cart/items/1' }).flush(cartView([cartLine(2, 1)]));
    await settle();
    fixture.detectChanges();
    expect(el().querySelectorAll('li.line').length).toBe(1);
  });

  it('greys an unavailable line, keeps it out of the total and disables checkout when nothing is available', async () => {
    const view = cartView([cartLine(1, 1)]);
    view.lines[0].available = false;
    view.lines[0].unavailableReason = 'hidden';
    view.itemCount = 0;
    view.subtotal = 0;
    view.deliveryEstimate = null;
    await setup(view);
    const line = el().querySelector('li.line')!;
    expect(line.classList).toContain('unavailable');
    expect(line.querySelector('.unavailable-label')?.textContent?.trim()).toBe('לא זמין יותר');
    expect(line.querySelector('hg-quantity-stepper')).toBeNull();
    expect(line.querySelector('button.remove')).not.toBeNull();
    expect(text()).not.toContain('זמן אספקה משוער');
    const checkout = el().querySelector<HTMLElement>('.checkout')!;
    expect(checkout.getAttribute('aria-disabled')).toBe('true');
    expect(checkout.getAttribute('href')).toBeNull();
  });

  it('labels a sold-out line "אזל מהמלאי"', async () => {
    const view = cartView([cartLine(1, 1), { ...cartLine(2, 1), available: false, unavailableReason: 'sold_out' }]);
    await setup(view);
    const line = el().querySelectorAll('li.line')[1];
    expect(line.querySelector('.unavailable-label')?.textContent?.trim()).toBe('אזל מהמלאי');
  });

  it('names each "הסרה" button by its visible word plus the model name (WCAG 2.5.3)', async () => {
    await setup(cartView([cartLine(1, 1), cartLine(2, 1)]));
    const buttons = Array.from(el().querySelectorAll('button.remove'));
    expect(buttons.every((b) => !b.hasAttribute('aria-label'))).toBe(true);
    const names = buttons.map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(names).toEqual(['הסרה של MODEL1', 'הסרה של MODEL2']);
    expect(buttons[0].querySelector('.visually-hidden [lang="en"]')?.textContent).toBe('MODEL1');
  });

  it('the polite notices region is there before the cart arrives', async () => {
    await setup(null);
    expect(text()).toContain('טוען…');
    expect(el().querySelector('ul.notices')?.getAttribute('aria-live')).toBe('polite');
    http.expectOne('/api/cart').flush(cartView([cartLine(1, 1)]));
  });

  for (const status of [404, 409]) {
    it(`reloads the cart after a write fails with ${status}`, async () => {
      await setup(cartView([cartLine(1, 2), cartLine(2, 1)]));
      el().querySelector<HTMLButtonElement>('button[aria-label="הגדלת הכמות"]')!.click();
      http.expectOne({ method: 'PATCH', url: '/api/cart/items/1' }).flush({}, { status, statusText: 'Error' });
      await settle();
      fixture.detectChanges();
      expect(el().querySelector('.error')?.textContent).toContain('לא הצלחנו לעדכן את הסל. נסו שוב.');
      http
        .expectOne({ method: 'GET', url: '/api/cart' })
        .flush(cartView([{ ...cartLine(1, 2), available: false, unavailableReason: 'hidden' }, cartLine(2, 1)]));
      await settle();
      fixture.detectChanges();
      expect(el().querySelector('li.line')?.classList).toContain('unavailable');
    });
  }

  it('does not reload after a write fails for another reason', async () => {
    await setup();
    el().querySelector<HTMLButtonElement>('button[aria-label="הגדלת הכמות"]')!.click();
    http.expectOne('/api/cart/items/1').flush({}, { status: 500, statusText: 'Server Error' });
    await settle();
    http.expectNone('/api/cart');
  });

  it('announces notices politely', async () => {
    await setup(cartView([cartLine(1, 1)], [{ variantId: 1, kind: 'quantity_clamped', messageHe: 'הכמות עודכנה' }]));
    const list = el().querySelector('ul.notices')!;
    expect(list.getAttribute('aria-live')).toBe('polite');
    expect(list.textContent).toContain('הכמות עודכנה');
  });

  it('renders nothing for shipping and coupon rows until their fields are set', async () => {
    await setup();
    expect(el().querySelector('.shipping-row')).toBeNull();
    expect(el().querySelector('.discount-row')).toBeNull();
  });

  it('shows shipping and discount rows when present', async () => {
    const view = cartView([cartLine(1, 1)]);
    view.shippingFrom = 25000;
    view.discount = { labelHe: 'קופון', amount: 10000, source: 'coupon', code: 'X' };
    await setup(view);
    const shipping = el().querySelector('.shipping-row')?.textContent?.replace(/\s+/g, ' ').trim();
    expect(shipping).toBe('משלוח החל מ־250 ₪');
    expect(el().querySelector('.discount-row')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('קופון: −100 ₪');
  });

  it('shows the discount line "{name}: −{price}" under the subtotal, and the coupon field', async () => {
    const view = cartView([cartLine(1, 2, 150000)]);
    view.discount = { labelHe: 'מבצע סוף עונה', amount: 30000, source: 'automatic', code: null };
    await setup(view);
    const row = el().querySelector('.summary .subtotal + .discount-row');
    expect(row?.textContent?.replace(/\s+/g, ' ').trim()).toBe('מבצע סוף עונה: −300 ₪');
    // R20: the signed number is isolated left-to-right, so the minus sits at the left of the digits.
    expect(row?.querySelector('bdi[dir="ltr"]')?.textContent).toBe('−300');
    expect(el().querySelector('.summary hg-coupon-field')).not.toBeNull();
    expect(el().querySelector('hg-coupon-field label')?.textContent).toContain('קוד קופון');
  });

  it('shows a coupon notice once, by the coupon field and not in the cart notices', async () => {
    const view = cartView(
      [cartLine(1, 1)],
      [
        { variantId: null, kind: 'coupon', messageHe: 'תוקף הקופון פג' },
        { variantId: 1, kind: 'price_changed', messageHe: 'המחיר עודכן' },
      ],
    );
    await setup(view);
    expect(el().querySelector('ul.notices')?.textContent).toContain('המחיר עודכן');
    expect(el().querySelector('ul.notices')?.textContent).not.toContain('תוקף הקופון פג');
    // The coupon field fills its live region a moment after it appears (so the notice is announced).
    await settle();
    fixture.detectChanges();
    expect(el().querySelectorAll('.coupon-notice')).toHaveLength(1);
  });

  it('shows the empty state with a link to continue shopping', async () => {
    await setup(cartView());
    expect(text()).toContain('הסל ריק');
    const link = el().querySelector('a.btn')!;
    expect(link.textContent).toContain('להמשך קניות');
    expect(link.getAttribute('href')).toBe('/');
    expect(el().querySelector('.checkout')).toBeNull();
  });
});
