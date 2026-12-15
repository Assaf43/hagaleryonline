import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  type ElementRef,
  PLATFORM_ID,
  PendingTasks,
  afterNextRender,
  inject,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { SiteFooter } from './layout/site-footer';
import { SiteHeader } from './layout/site-header';
import { NavProgress } from './layout/nav-progress';
import { MenuData } from './layout/menu-data';
import { AnnouncementBar } from './content/announcement-bar';
import { SiteContentStore } from './content/site-content.store';

@Component({
  selector: 'hg-root',
  imports: [RouterOutlet, SiteHeader, SiteFooter, AnnouncementBar, NavProgress],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" [href]="skipHref()" (click)="skipToMain($event)">דילוג לתוכן</a>
    <hg-nav-progress />
    <hg-announcement-bar />
    <hg-site-header />
    <main #main id="main" tabindex="-1">
      <router-outlet />
    </main>
    <hg-site-footer />
  `,
  styles: `
    .skip-link {
      position: absolute;
      inset-inline-start: var(--space-3);
      inset-block-start: -100px;
      z-index: 50;
      padding: var(--space-2) var(--space-4);
      background: var(--color-surface);
      border-radius: var(--radius-sm);

      &:focus {
        inset-block-start: var(--space-3);
      }
    }

    main {
      display: block;
      min-block-size: 60vh;
      outline: none;
    }
  `,
})
export class App {
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');
  /**
   * "#main" alone resolves against <base href="/"> and leads to the home page, so the link carries the current path
   * (also in the server render, before hydration); after hydration a click moves the focus without navigating.
   */
  protected readonly skipHref = toSignal(
    inject(Router).events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => `${e.urlAfterRedirects.split('#')[0]}#main`),
    ),
    { initialValue: '#main' },
  );

  protected skipToMain(event: Event) {
    event.preventDefault();
    this.main().nativeElement.focus();
  }

  constructor() {
    void inject(MenuData).load();
    const content = inject(SiteContentStore);
    void inject(PendingTasks).run(() => content.load());
    // A new page starts at the top; filter and "load more" changes (same path) keep the scroll.
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      let path = '';
      inject(Router)
        .events.pipe(
          filter((e) => e instanceof NavigationEnd),
          takeUntilDestroyed(inject(DestroyRef)),
        )
        .subscribe((e) => {
          const next = e.urlAfterRedirects.split(/[?#]/)[0];
          if (path && next !== path) {
            window.scrollTo({ top: 0 });
            this.focusHeading();
          }
          path = next;
        });
    }
  }

  private readonly injector = inject(Injector);

  /**
   * A-04: after a client-side navigation to another page, the focus goes to its h1 (made focusable), so a screen
   * reader announces the new page instead of staying on a link of the old one.
   */
  private focusHeading(): void {
    afterNextRender(
      () => {
        const main = this.main().nativeElement;
        // A page whose h1 comes with its data (account, order) gets <main> (tabindex -1, the skip-link target).
        const target = main.querySelector<HTMLElement>('h1') ?? main;
        if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }
}
