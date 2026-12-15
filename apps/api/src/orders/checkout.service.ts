import { Injectable } from '@nestjs/common';
import {
  CHECKOUT_EMAIL_PATTERN,
  CHECKOUT_FIELD_MESSAGES_HE,
  CHECKOUT_LIMITS,
  CHECKOUT_PHONE_PATTERN,
  MAX_FLOOR,
  type CheckoutAddress,
  type CheckoutContact,
  type CheckoutField,
  type CheckoutPrefill,
  type CheckoutRequest,
  type CheckoutResponse,
  type ShippingMethod,
  type ShippingOption,
} from '@hg/models';
import type { ComputedLine } from '../cart/cart-lines.js';
import { computeCartLines, pricingLine } from '../cart/cart-lines.js';
import { deliveryEstimate } from '../cart/cart-rules.js';
import { CartService, type CartOwner } from '../cart/cart.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { OrderChannel, OrderShippingMethod, OrderStatus, type Prisma } from '../generated/prisma/client.js';
import { PAYABLE_ORDER, PaymentsService, type PayableOrder } from '../payments/payments.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { priceCart } from '../promotions/cart-pricing.js';
import { couponProblemMessageHe } from '../promotions/discount-engine.js';
import { discountInfo, PromotionsService } from '../promotions/promotions.service.js';
import { MarketingService } from '../marketing/marketing.service.js';
import type { ShipmentItem } from '../shipping/shipping-provider.js';
import { ShippingNotConfiguredError, ShippingService } from '../shipping/shipping.service.js';
import { lockCart, lockStoreCart, lockVariants, lockWelcome } from './locks.js';
import { OrderTokens } from './order-token.js';
import {
  cartChanged,
  couponInvalid,
  emptyCart,
  fieldError,
  invalidInput,
  priceChanged,
  shippingUnavailable,
  shortage,
  zeroTotal,
} from './order-errors.js';
import { reservedUntil } from './order-number.js';
import { listAddresses } from '../customers/address-view.js';

export const ORDER_METHOD: Record<ShippingMethod, OrderShippingMethod> = {
  curbside: OrderShippingMethod.CURBSIDE,
  full_service: OrderShippingMethod.FULL_SERVICE,
};

/** How `placeOrder` is called: by the website checkout, or by the seller's store checkout (Phase 6, spec §4.4). */
export interface PlaceOrderOptions {
  /**
   * The account the order is for: the session's on the website, the cart's confirmed `storeCustomerId` at the store.
   * It takes the account's lock (`lockWelcome`), its personal codes are checked against it, and it is stored on the
   * order. With an account the cart is a member's (decision 90, spec §9): it is priced by `priceCart` with member
   * prices (best of two, decision 92).
   */
  customerId: string | null;
  channel: 'web' | 'store';
  /** Store orders only (both required there, DB CHECK `orders_store_channel_check`). */
  sellerId?: number;
  storeId?: number;
  /**
   * Store orders: runs in the transaction right after the cart lock (the seller's store-cart lock and the welcome lock
   * are held too), before anything is changed, to re-check what the request read (the confirmed customer, no order on
   * the cart yet). Throws to refuse.
   */
  verify?: (tx: Prisma.TransactionClient, cartId: string) => Promise<void>;
  /**
   * Runs in the same transaction after the order is created: the website records the marketing consent, the store
   * saves the address, asks for consent by SMS and audits.
   */
  afterCreate?: (tx: Prisma.TransactionClient, order: { id: string; number: number }) => Promise<void>;
}

/**
 * Checkout (spec §5.2, CHK-01–04): turns the cart of the cookie into an order that holds its stock for 20 minutes,
 * then opens the payment provider's page.
 *
 * Order of operations — locks are held only around the stock check and the insert:
 *  1. Validate the request (400 with the first invalid field) and resolve the cart and the locality.
 *  2. Without locks: recompute the cart lines (computeCartLines, the same code as the cart view) and quote shipping
 *     for them through ShippingService.quote (the only way to price shipping; 503 when it is not configured).
 *  3. One transaction: lock the cart row (one checkout per cart at a time), expire this cart's earlier pending
 *     orders (a customer who comes back from the payment page does not block their own stock), lock the variant
 *     rows in id order, recompute the lines under the locks — fresh prices, fresh available stock — and check them:
 *     the lines must be the ones that were quoted (else 409 `cart_changed`) and each must fit its limit (else 409
 *     `insufficient_stock` with the line and its new limit). The shipping is quoted once more from these locked lines
 *     (a price-list change in between is picked up). The one discount (spec §6) is recomputed from the locked lines
 *     and the cart's coupon (read under the cart lock, so it cannot change meanwhile): a coupon used up since the
 *     customer saw it → 409 `coupon_invalid`; any other change (a promotion that ended, a coupon that expired) shows
 *     in the total. When the total the customer saw (`expectedTotal`, required) differs from the recomputed one
 *     (subtotal − discount + shipping), nothing is created: 409 `price_changed` with the new total; a total of 0
 *     is refused too (422 `zero_total`, decision 109). Then create
 *     the order, its items, the discount snapshot and the reservation. A usage limit counts paid orders plus live
 *     pending orders of other carts (spec §6); the limited promotion rows are locked last, so two checkouts cannot both
 *     take a coupon's last use. A pending order whose reservation ran out no longer holds a use, but if it is paid
 *     late it is honored and counted, even past the limit (Review Focus 5). `shown` / top category come from the catalog snapshot, which admin
 *     writes invalidate at once in this process (a multi-process deploy would see it up to 60 s late — Phase 9).
 *  4. After commit: ask the payment provider for a payment page and record the payment (PaymentsService).
 *
 * With a customer session (spec §6.4) the order stores `customerId`; a guest order never does (decision 77). A
 * personal code (decisions 93–94, spec §5.2) is the cart's coupon like any other, checked against the account. Its
 * transaction first takes the account's advisory lock (`lockWelcome`, before the cart lock), so two checkouts of one
 * account — from any two of its carts (the website cart, a store cart) — run one after the other: the second sees the
 * first's live pending order holding the code (`orders.personal_code_id`) and gets 409 `coupon_invalid` instead of a
 * second use of it.
 */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cart: CartService,
    private readonly catalog: CatalogService,
    private readonly shipping: ShippingService,
    private readonly payments: PaymentsService,
    private readonly promotions: PromotionsService,
    private readonly marketing: MarketingService,
    private readonly tokens: OrderTokens,
  ) {}

  /**
   * The website checkout. With the marketing box the order keeps it (with its time) and the contact e-mail's consent
   * is recorded in the order's transaction (source `checkout`, decision 95): subscribed at once when it is the
   * signed-in account's verified e-mail, otherwise `pending` with a confirmation link e-mailed (a guest, or another
   * address). The link request's result (sent, already subscribed, throttled) does not change the answer.
   */
  async checkout(
    token: string | undefined,
    body: unknown,
    customerId: string | null = null,
    meta: { ip?: string } = {},
  ): Promise<CheckoutResponse> {
    const input = parseCheckoutRequest(body);
    // Signed in: the account's cart (found by the session); a guest: the cookie's cart.
    const order = await this.placeOrder({ token, customerId }, input, {
      customerId,
      channel: 'web',
      afterCreate: input.marketingConsent ? (tx) => this.recordConsent(tx, input, customerId, meta.ip) : undefined,
    });
    // 4. The provider call, outside the transaction.
    return { redirectUrl: await this.payments.openPaymentPage(order, 'order') };
  }

  /**
   * Steps 1–3 above for the owner's cart (the website's cookie or account cart, or a seller's store cart): the one
   * code path that turns a cart into an order (decision 87). A store order (`channel: 'store'`) first takes the
   * seller's store-cart lock — store-cart → welcome → cart → orders → variants → promotions (locks.ts) — so it never
   * deadlocks with the store customer endpoints and a new sale cannot delete the cart meanwhile; `opts.verify` then
   * re-checks the request under the cart lock. The caller opens the payment page after commit.
   */
  async placeOrder(owner: CartOwner, input: CheckoutRequest, opts: PlaceOrderOptions): Promise<PayableOrder> {
    const { customerId } = opts;
    const store = opts.channel === 'store';
    if (store && (opts.sellerId === undefined || opts.storeId === undefined))
      throw new Error('A store order needs its seller and store');
    // 1. Cart and locality.
    const cart = await this.cart.resolve(owner);
    if (!cart) throw emptyCart();
    const locality = await this.prisma.locality.findUnique({ where: { id: input.address.localityId } });
    if (!locality) throw fieldError('address.localityId', MESSAGES['address.localityId']);
    const snapshot = await this.catalog.snapshot();

    // 2. Lines and shipping quote, without locks (only the shipment is used: prices are recomputed under the locks).
    const quoted = orderable(await computeCartLines(this.prisma, cart.id, snapshot, await this.promotions.saleRules()));
    if (quoted.length === 0) throw emptyCart();
    await this.quote(toShipment(quoted), input);

    // 3. Lock, re-verify, create.
    const order = await this.prisma.$transaction(
      async (tx) => {
        // The seller's lock, then the account's (store-cart → welcome → cart → orders → variants → promotions, locks.ts).
        if (store) await lockStoreCart(tx, opts.sellerId!);
        if (customerId) await lockWelcome(tx, customerId);
        if (!(await lockCart(tx, cart.id))) throw emptyCart();
        // Under the cart lock, before this cart's pending orders are expired below.
        await opts.verify?.(tx, cart.id);
        const { couponCode } = await tx.cart.findUniqueOrThrow({
          where: { id: cart.id },
          select: { couponCode: true },
        });
        await tx.order.updateMany({
          where: { cartId: cart.id, status: OrderStatus.PENDING_PAYMENT },
          data: { status: OrderStatus.EXPIRED },
        });
        const variantIds = (
          await tx.cartItem.findMany({ where: { cartId: cart.id }, select: { variantId: true } })
        ).map((i) => i.variantId);
        await lockVariants(tx, variantIds);

        // The live sale rules (decision 118), read — not locked — from the shared 60 s cache (outside this transaction,
        // dates checked now): a sale that started or ended since the customer saw the cart changes the total, so the old
        // `expectedTotal` is refused below (`price_changed`). A promotion save clears the cache.
        const saleRules = await this.promotions.saleRules();
        const lines = orderable(await computeCartLines(tx, cart.id, snapshot, saleRules));
        // Every validated line must be under its lock: a line added to the cart after the ids were read is not,
        // so the cart changed under us (fail closed rather than validate it unlocked).
        const locked = new Set(variantIds);
        if (lines.some((l) => !locked.has(l.variantId))) throw cartChanged();
        if (!sameShipment(toShipment(lines), toShipment(quoted))) throw cartChanged();
        const short = lines.find((l) => l.storedQuantity > l.limit);
        if (short) throw shortage(short.variantId, short.limit);

        // Quoted from the locked lines: the price list may have changed since the unlocked quote above.
        const option = await this.quote(toShipment(lines), input);
        // Never null: there is at least one line.
        const estimate = deliveryEstimate(lines.map((l) => ({ ...l, available: true })));
        if (!estimate) throw emptyCart();
        // The one discount of the order (decision 70), on the locked lines at their current prices. The limited
        // promotions are locked last (cart → orders → variants → promotions), so their uses — paid plus live
        // pending orders of other carts (this cart's were just expired) — hold until commit (spec §6).
        // A personal code's template row is locked there too, and only THEN is it read whether the code was used,
        // which orders hold it and whether the account has a paid order (a welcome code). The webhook paying an order
        // that holds a code of this template holds that row (its use +1) before it marks the code used, so either
        // these reads wait for it and see the order paid, or the webhook waits for this commit and every read here
        // still sees the order pending (the code held → 409 `coupon_invalid`).
        // A members-only coupon's row is locked there too, so its once-per-account count (paid plus live pending
        // orders of the account) holds until commit; two checkouts of one account already wait for each other on the
        // account's lock taken first.
        await this.promotions.lockLimited(tx, couponCode);
        const customer = await this.promotions.welcomeCustomer(tx, customerId);
        // The one pricing function (decision 92): an account's cart is priced at member prices and at regular prices,
        // the lower total wins; a guest's at regular prices. Same as the cart view, so `expectedTotal` matches.
        const isMember = customerId !== null;
        const priced = await priceCart({
          lines: lines.map((l) => pricingLine(l, l.storedQuantity)),
          isMember,
          evaluate: (discountLines) =>
            this.promotions.evaluate(tx, discountLines, couponCode, { cartId: cart.id, customer, isMember }),
        });
        const evaluated = priced.discount;
        // Used up — or, a personal code, used or held by another live order of the account — since the customer saw it.
        if (evaluated.couponProblem === 'exhausted')
          throw couponInvalid(couponProblemMessageHe('exhausted', evaluated.coupon));
        const { subtotal } = priced;
        const discount = evaluated.applied?.amount ?? 0;
        const info = discountInfo(evaluated);
        const total = priced.total + option.total;
        if (input.expectedTotal !== total) throw priceChanged(total);
        // Decision 109: a ₪0 order is never placed, on the website or in the store (this is the one path of both).
        // Thrown before any write of this transaction lands, so the rollback leaves nothing: no order, no
        // reservation, no coupon or personal-code use, and this cart's earlier pending orders stay as they were.
        // A payment retry of an existing order does not come here (its total is fixed, and was > 0). Lifting the
        // rule is removing this check, together with the payment provider's ₪0 handling (Phase 9f).
        if (total === 0) throw zeroTotal();
        const order = await tx.order.create({
          data: {
            channel: store ? OrderChannel.STORE : OrderChannel.WEB,
            sellerId: store ? opts.sellerId : null,
            storeId: store ? opts.storeId : null,
            // Spec 9a.7: the link token is stored sealed only; the plain column stays null.
            publicTokenSealed: this.tokens.issue().sealed,
            status: OrderStatus.PENDING_PAYMENT,
            contact: { ...input.contact },
            address: { ...input.address, localityNameHe: locality.nameHe },
            method: ORDER_METHOD[input.method],
            shippingTotal: option.total,
            shippingLines: option.lines.map((l) => ({ ...l })),
            subtotal,
            discount,
            discountInfo: info ? { ...info } : undefined,
            pricing: priced.pricing,
            promotionId: evaluated.promotion?.id ?? null,
            // A personal code: this live pending order holds it until paid (then it is marked used) or released.
            personalCodeId: evaluated.promotion?.personalCodeId ?? null,
            total,
            deliveryEstimate: estimate,
            paymentProvider: this.payments.providerCode,
            shippingProvider: this.shipping.providerCode,
            cartId: cart.id,
            customerId,
            marketingConsent: input.marketingConsent === true,
            marketingConsentAt: input.marketingConsent ? new Date() : null,
            reservedUntil: reservedUntil(),
            items: {
              // The unit price actually charged, from the pricing that won.
              create: lines.map((l, i) => ({
                variantId: l.variantId,
                sku: l.sku,
                modelName: l.modelName,
                nameHe: l.nameHe,
                optionLabels: l.optionLabels,
                unitPrice: priced.lines[i].unitPrice,
                quantity: l.storedQuantity,
                lineTotal: priced.lines[i].lineTotal,
                atMemberPrice: priced.lines[i].atMemberPrice,
                atSalePrice: priced.lines[i].atSalePrice,
                salePromotionId: priced.lines[i].salePromotionId,
              })),
            },
          },
          select: PAYABLE_ORDER,
        });
        await opts.afterCreate?.(tx, order);
        return order;
      },
      { timeout: 15_000 },
    );
    return order;
  }

  private async recordConsent(
    tx: Prisma.TransactionClient,
    input: CheckoutRequest,
    customerId: string | null,
    ip: string | undefined,
  ): Promise<void> {
    const email = input.contact.email.trim().toLowerCase();
    const actor = { customerId, ip };
    const account = customerId
      ? await tx.customer.findUnique({ where: { id: customerId }, select: { email: true, emailVerifiedAt: true } })
      : null;
    if (customerId && account?.emailVerifiedAt && account.email === email)
      await this.marketing.subscribeVerified(tx, { email, customerId, source: 'checkout', actor });
    else await this.marketing.requestConfirmation(tx, { email, source: 'checkout', channel: 'email', actor });
  }

  /** GET /api/checkout/prefill: the account's contact and saved addresses, default first (spec §6.4). */
  async prefill(customerId: string): Promise<CheckoutPrefill> {
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    return {
      contact: { fullName: customer.fullName, phone: customer.phone, email: customer.email ?? '' },
      addresses: await listAddresses(this.prisma, customerId),
    };
  }

  /** The chosen method's quote; 503 when the price list is not configured. */
  private async quote(items: ShipmentItem[], input: CheckoutRequest): Promise<ShippingOption> {
    const { localityId, floor, hasElevator } = input.address;
    try {
      const quote = await this.shipping.quote(items, { localityId, floor, hasElevator });
      const option = quote.methods.find((m) => m.method === input.method);
      if (!option) throw shippingUnavailable();
      return option;
    } catch (e) {
      if (e instanceof ShippingNotConfiguredError) throw shippingUnavailable();
      throw e;
    }
  }
}

/**
 * The lines an order is made of: every line still shown on the site, with the quantity in the cart. A hidden line
 * is left out (it is no longer for sale, and the cart says so); a shown line asking for more than its limit —
 * including a sold-out one — is a shortage, never silently dropped or reduced.
 */
function orderable(lines: ComputedLine[]): ComputedLine[] {
  return lines.filter((l) => l.shown && l.topCategoryId !== null);
}

function toShipment(lines: ComputedLine[]): ShipmentItem[] {
  return lines.map((l) => ({ variantId: l.variantId, topCategoryId: l.topCategoryId!, quantity: l.storedQuantity }));
}

function sameShipment(a: ShipmentItem[], b: ShipmentItem[]): boolean {
  const key = (items: ShipmentItem[]) =>
    items
      .map((i) => `${i.variantId}:${i.topCategoryId}:${i.quantity}`)
      .sort()
      .join(',');
  return key(a) === key(b);
}

// ---------- Validation (spec §5.1) ----------

/** The Hebrew field messages and limits are shared with the storefront's form (`@hg/models`). */
export const MESSAGES = CHECKOUT_FIELD_MESSAGES_HE;
const L = CHECKOUT_LIMITS;
const METHODS: readonly ShippingMethod[] = ['curbside', 'full_service'];

/** Validates and normalizes a checkout request; throws 400 `{ code: 'invalid_field', field, messageHe }` on the first bad field. */
export function parseCheckoutRequest(body: unknown): CheckoutRequest {
  const root = record(body);
  const contact = record(root.contact);
  const fail = (field: CheckoutField) => fieldError(field, MESSAGES[field]);

  const fullName = text(contact.fullName);
  if (fullName === null || fullName.length < L.fullNameMin || fullName.length > L.fullNameMax)
    throw fail('contact.fullName');
  const phone = typeof contact.phone === 'string' ? contact.phone.replace(/[\s-]/g, '') : null;
  if (phone === null || !CHECKOUT_PHONE_PATTERN.test(phone)) throw fail('contact.phone');
  const email = text(contact.email);
  if (email === null || email.length > L.emailMax || !CHECKOUT_EMAIL_PATTERN.test(email)) throw fail('contact.email');
  const checkedContact: CheckoutContact = { fullName, phone, email };
  return { contact: checkedContact, ...parseOrderFields(root) };
}

/**
 * The checkout's fields after the contact, in the same order and with the same errors: the address, the method, the
 * terms, then `expectedTotal` and `marketingConsent`. The store checkout (Phase 6) uses it alone: its contact is the
 * confirmed account's.
 */
export function parseOrderFields(body: unknown): Omit<CheckoutRequest, 'contact'> {
  const root = record(body);
  const fail = (field: CheckoutField) => fieldError(field, MESSAGES[field]);
  const checkedAddress = parseCheckoutAddress(record(root.address));

  if (typeof root.method !== 'string' || !METHODS.includes(root.method as ShippingMethod)) throw fail('method');
  if (root.acceptTerms !== true) throw fail('acceptTerms');

  // Required: an order is never charged at a total the customer did not see (checked after the form fields, so a
  // form error still names its field).
  const expectedTotal = root.expectedTotal;
  if (typeof expectedTotal !== 'number' || !Number.isSafeInteger(expectedTotal) || expectedTotal < 0)
    throw invalidInput();
  const marketingConsent = root.marketingConsent ?? false;
  if (typeof marketingConsent !== 'boolean') throw invalidInput();
  return {
    address: checkedAddress,
    method: root.method as ShippingMethod,
    acceptTerms: true,
    expectedTotal,
    marketingConsent,
  };
}

/**
 * Validates a delivery address (spec §5.1): the checkout's and the account's saved addresses (spec §6.3) follow the
 * same rules. Throws 400 `{ code: 'invalid_field', field: 'address.…', messageHe }` on the first bad field. Whether
 * the locality exists is the caller's check.
 */
export function parseCheckoutAddress(raw: unknown): CheckoutAddress {
  const address = record(raw);
  const fail = (field: CheckoutField) => fieldError(field, MESSAGES[field]);
  const { localityId, floor, hasElevator } = address;
  if (typeof localityId !== 'number' || !Number.isSafeInteger(localityId) || localityId < 1)
    throw fail('address.localityId');
  const street = text(address.street);
  if (!street || street.length > L.streetMax) throw fail('address.street');
  const houseNumber = text(address.houseNumber);
  if (!houseNumber || houseNumber.length > L.houseNumberMax) throw fail('address.houseNumber');
  const apartment = optionalText(address.apartment, L.apartmentMax);
  if (apartment === undefined) throw fail('address.apartment');
  if (typeof floor !== 'number' || !Number.isInteger(floor) || floor < 0 || floor > MAX_FLOOR)
    throw fail('address.floor');
  if (typeof hasElevator !== 'boolean') throw fail('address.hasElevator');
  const notes = optionalText(address.notes, L.notesMax);
  if (notes === undefined) throw fail('address.notes');
  return { localityId, street, houseNumber, apartment, floor, hasElevator, notes };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Trimmed string, or null when not a string. */
function text(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null;
}

/** Optional trimmed text: null when missing or blank, undefined when invalid (not a string or too long). */
function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length > max) return undefined;
  return trimmed || null;
}
