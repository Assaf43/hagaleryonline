import { SiteContentStore } from '../content/site-content.store';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { PageMeta } from '../core/page-meta';
import { CustomerStore } from './customer.store';
import { OrderDetailPage } from './order-detail.page';
import { failWith, orderView, provideAccountTesting, signedIn, tick, flushCarts } from './account.testing';

const URL = '/api/account/orders/100001';

describe('OrderDetailPage (account)', () => {
  let fixture: ComponentFixture<OrderDetailPage>;
  let http: HttpTestingController;
  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  const button = (label: string) =>
    [...el().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(label));
  const settle = async () => {
    await tick();
    fixture.detectChanges();
  };

  async function setup(first: ReturnType<typeof orderView> | 404) {
    http = provideAccountTesting();
    signedIn(TestBed.inject(CustomerStore));
    fixture = TestBed.createComponent(OrderDetailPage);
    fixture.componentRef.setInput('number', '100001');
    fixture.detectChanges();
    await tick();
    const req = http.expectOne(URL);
    if (first === 404) failWith(req, 404, 'not_found');
    else req.flush(first);
    await settle();
  }

  // jsdom has no modal dialog: a minimal stand-in that tracks `open`.
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute('open');
    };
  });

  afterEach(() => http.verify());

  it('is noindex and reuses the order view (lines, address, totals)', async () => {
    http = provideAccountTesting();
    signedIn(TestBed.inject(CustomerStore));
    const set = vi.spyOn(TestBed.inject(PageMeta), 'set');
    fixture = TestBed.createComponent(OrderDetailPage);
    fixture.componentRef.setInput('number', '100001');
    fixture.detectChanges();
    await tick();
    http.expectOne(URL).flush(orderView('paid'));
    await settle();
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ noindex: true }));
    expect(el().querySelector('hg-order-detail')).not.toBeNull();
    expect(text()).toContain('ALBA');
    expect(text()).toContain('הרצל 12');
    expect(text()).toContain('3,450');
    expect(text()).toContain('שולמה');
  });

  it('links to the return and damaged forms (order number only) only for a delivered order', async () => {
    await setup(orderView('delivered'));
    const hrefs = [...el().querySelectorAll<HTMLAnchorElement>('a[href^="/returns"]')].map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toEqual(['/returns?order=100001', '/returns/damaged?order=100001']);
  });

  it('after the return deadline only the damaged-product link stays', async () => {
    await setup(orderView('delivered', { returnUntil: '2020-01-01T21:59:59.999Z' }));
    const hrefs = [...el().querySelectorAll<HTMLAnchorElement>('a[href^="/returns"]')].map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toEqual(['/returns/damaged?order=100001']);
  });

  it('has no return or damaged links before delivery', async () => {
    await setup(orderView('shipped'));
    expect(el().querySelector('a[href^="/returns"]')).toBeNull();
  });

  it('does not list documents (they open only with the order token, which the account does not have)', async () => {
    await setup(orderView('paid', { invoices: [{ id: 'inv1', type: 'tax_invoice', number: '1001' } as never] }));
    expect(el().querySelector('.document-list')).toBeNull();
  });

  it('hides "retry payment" and says to use the link in the order e-mail', async () => {
    await setup(orderView('payment_failed', { canRetryPayment: true }));
    expect(button('נסו לשלם שוב')).toBeUndefined();
    expect(text()).toContain('להשלמת התשלום אפשר להשתמש בקישור שנשלח במייל ההזמנה');
  });

  it('does not show that line when payment cannot be retried', async () => {
    await setup(orderView('paid'));
    expect(text()).not.toContain('להשלמת התשלום');
  });

  it('hides empty tel and mailto links while the site details are missing', async () => {
    await setup(orderView('paid'));
    const hint = el().querySelector('.hint')!;
    expect(hint.textContent).toContain('לביטול ההזמנה פנו לשירות הלקוחות');
    expect(hint.querySelector('a')).toBeNull();
  });

  it('shows the phone and e-mail links when the site details are there', async () => {
    http = provideAccountTesting();
    signedIn(TestBed.inject(CustomerStore));
    TestBed.inject(SiteContentStore).site.set({
      supportPhone: '03-1234567',
      supportEmail: 'help@example.test',
      whatsapp: '',
      shippingHtml: '',
      accessibilityCoordinator: null,
      announcement: null,
      announcements: [],
      footerPages: [],
    });
    fixture = TestBed.createComponent(OrderDetailPage);
    fixture.componentRef.setInput('number', '100001');
    fixture.detectChanges();
    await tick();
    http.expectOne(URL).flush(orderView('paid'));
    await settle();
    expect(el().querySelector('.hint a[href^="tel:"]')?.textContent).toBe('03-1234567');
    expect(el().querySelector('.hint a[href^="mailto:"]')?.textContent).toBe('help@example.test');
  });

  it('cancels an unpaid order with the account endpoint after a confirmation', async () => {
    await setup(orderView('pending_payment'));
    button('ביטול ההזמנה')!.click();
    fixture.detectChanges();
    button('כן, לבטל')!.click();
    const req = http.expectOne('/api/account/orders/100001/cancel');
    expect(req.request.method).toBe('POST');
    req.flush(orderView('cancelled'));
    await settle();
    expect(text()).toContain('ההזמנה בוטלה');
    expect(button('ביטול ההזמנה')).toBeUndefined();
  });

  it('a 409 on cancel says it is no longer possible and shows the real state', async () => {
    await setup(orderView('pending_payment'));
    button('ביטול ההזמנה')!.click();
    fixture.detectChanges();
    button('כן, לבטל')!.click();
    failWith(http.expectOne('/api/account/orders/100001/cancel'), 409, 'invalid_transition');
    await tick();
    http.expectOne(URL).flush(orderView('paid'));
    await settle();
    expect(text()).toContain('אי אפשר לבטל את ההזמנה כעת');
  });

  it('a signed-out answer (401) goes to sign-in with ?next=', async () => {
    http = provideAccountTesting();
    signedIn(TestBed.inject(CustomerStore));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(OrderDetailPage);
    fixture.componentRef.setInput('number', '100001');
    fixture.detectChanges();
    await tick();
    failWith(http.expectOne(URL), 401, 'not_authenticated');
    await settle();
    expect(TestBed.inject(CustomerStore).me()).toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/account'], { queryParams: { next: expect.any(String) } });
    flushCarts(http);
  });

  it('shows not found for another account order', async () => {
    await setup(404);
    expect(text()).toContain('ההזמנה לא נמצאה');
  });
});
