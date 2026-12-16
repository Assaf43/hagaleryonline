import { SiteContentStore } from '../content/site-content.store';
import { BRAND } from '@hg/models';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter } from 'rxjs';
import { LucideChevronDown, LucideHeart, LucideMenu, LucideShoppingBag, LucideUser, LucideX } from '@lucide/angular';
import { ThemeToggle } from '@hg/ui';
import { CustomerStore } from '../account/customer.store';
import { MiniCart } from '../cart/mini-cart';
import { ResponsiveImage } from '../catalog/responsive-image';
import { CartStore } from '../core/cart.store';
import { FavoritesStore } from '../core/favorites.store';
import { MenuData } from './menu-data';
import { SearchBox } from './search-box';

/** How long the pointer rests on a room before its mega-menu opens, so crossing the row does not flash panels (D4). */
export const HOVER_OPEN_MS = 150;

/**
 * Sticky header (NAV-01, NAV-02, NAV-03): logo, one menu item per room with its mega-menu (D4), search, theme switch and
 * favorites (CMP-01), the account (ACC-01: "התחברות", or "החשבון שלי" once the browser knows a customer is signed
 * in) and the cart (CRT-01), which opens the mini cart.
 * Desktop: one disclosure button per room (only rooms with products, decision 44), each opening its own mega-menu
 * (furniture types, "all products", the room's header photo), then "מבצעים" and "חדש" (spec §6.6). Phones get a
 * full-screen drawer built on <dialog>, which traps focus and closes with Escape.
 */
@Component({
  selector: 'hg-site-header',
  imports: [
    RouterLink,
    RouterLinkActive,
    ThemeToggle,
    SearchBox,
    LucideChevronDown,
    LucideHeart,
    LucideMenu,
    LucideShoppingBag,
    LucideUser,
    LucideX,
    MiniCart,
    ResponsiveImage,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './site-header.html',
  styleUrl: './site-header.scss',
})
export class SiteHeader {
  protected readonly brand = BRAND.name;
  protected readonly menu = inject(MenuData);
  protected readonly content = inject(SiteContentStore);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly drawer = viewChild.required<ElementRef<HTMLDialogElement>>('drawer');
  private readonly headerEl = viewChild<ElementRef<HTMLElement>>('headerEl');

  /** Slug of the room whose mega-menu is open; one at a time. */
  protected readonly openRoom = signal<string | null>(null);
  private hoverTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly favorites = inject(FavoritesStore);
  /** Favorites live on the device: the server and the hydration pass show none, then the browser's count. */
  private readonly hydrated = signal(false);
  protected readonly favoritesCount = computed(() => (this.hydrated() ? this.favorites.count() : 0));

  /** The cart belongs to a cookie: the server render never reads it, the browser loads it after hydration. */
  private readonly cart = inject(CartStore);
  protected readonly cartCount = computed(() => (this.hydrated() ? this.cart.count() : 0));

  /** The session is an httpOnly cookie: the server render and the hydration pass show the signed-out icon. */
  private readonly customer = inject(CustomerStore);
  private readonly signedIn = computed(() => this.hydrated() && this.customer.me() !== null);
  protected readonly accountLabel = computed(() => (this.signedIn() ? 'החשבון שלי' : 'התחברות'));
  protected readonly accountLink = computed(() => (this.signedIn() ? '/account/orders' : '/account'));

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      this.hydrated.set(true);
      void this.cart.load();
      void this.customer.load();
      this.publishHeight(destroyRef);
    });
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => {
        this.close();
        this.closeDrawer();
      });
  }

  /**
   * The sticky header's height as --header-block-size on <html>, kept current while it changes (announcement bar,
   * breakpoints, zoom). The storefront styles turn it into scroll padding so a focused element is never under the
   * header (audit F-01, WCAG 2.4.11). CSSOM writes are allowed by the CSP (no inline style attribute).
   */
  private publishHeight(destroyRef: DestroyRef) {
    const header = this.headerEl()?.nativeElement;
    if (!header || typeof ResizeObserver === 'undefined') return;
    const root = this.document.documentElement;
    const write = () =>
      root.style.setProperty('--header-block-size', `${Math.ceil(header.getBoundingClientRect().height)}px`);
    write();
    const observer = new ResizeObserver(write);
    observer.observe(header);
    destroyRef.onDestroy(() => {
      clearTimeout(this.hoverTimer);
      observer.disconnect();
      root.style.removeProperty('--header-block-size');
    });
  }

  /** The pointer rests on a room: its menu opens after `HOVER_OPEN_MS`, unless the pointer leaves first. */
  protected hoverOpen(slug: string) {
    clearTimeout(this.hoverTimer);
    this.hoverTimer = setTimeout(() => this.openRoom.set(slug), HOVER_OPEN_MS);
  }

  /** Leaving a room closes its menu at once (and cancels a pending open). */
  protected hoverClose(slug: string) {
    clearTimeout(this.hoverTimer);
    if (this.openRoom() === slug) this.openRoom.set(null);
  }

  /** A mouse on a hover device already opened (or is opening) the menu, so its click keeps it open; keyboard and touch toggle. */
  protected roomClick(event: MouseEvent, slug: string) {
    clearTimeout(this.hoverTimer);
    const hoverCapable = matchMedia('(hover: hover)').matches;
    const keepOpen = event.detail > 0 && hoverCapable;
    this.openRoom.set(keepOpen || this.openRoom() !== slug ? slug : null);
  }

  protected close() {
    clearTimeout(this.hoverTimer);
    this.openRoom.set(null);
  }

  /** Escape inside a menu: it closes and the focus goes back to that room's button, not to <body> (audit F-03). */
  protected closeToTrigger(slug: string) {
    this.close();
    this.document.getElementById(`nav-room-${slug}`)?.focus();
  }

  /** Keyboard users tabbing out of a room's item close its menu. */
  protected focusOut(event: FocusEvent, slug: string) {
    const next = event.relatedTarget as Node | null;
    if (next && !(event.currentTarget as HTMLElement).contains(next) && this.openRoom() === slug) this.close();
  }

  protected openCart() {
    this.cart.miniCartOpen.set(true);
  }

  /** Whether the phone drawer is open, for the menu button's aria-expanded (audit A-05). */
  protected readonly drawerOpen = signal(false);

  protected openDrawer() {
    this.drawer().nativeElement.showModal();
    this.drawerOpen.set(true);
  }

  protected closeDrawer() {
    const dialog = this.drawer()?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  /** Clicking the dark backdrop of the drawer closes it. */
  protected drawerClick(event: MouseEvent) {
    if (event.target === this.drawer().nativeElement) this.closeDrawer();
  }
}
