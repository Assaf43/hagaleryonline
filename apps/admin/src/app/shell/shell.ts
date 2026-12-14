import { BreakpointObserver } from '@angular/cdk/layout';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatMenuModule } from '@angular/material/menu';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { map } from 'rxjs';
import {
  LucideActivity,
  LucideBadgePercent,
  LucideBookOpen,
  LucideCircleQuestionMark,
  LucideCalendarClock,
  LucideFileSpreadsheet,
  LucideFileText,
  LucideFolderTree,
  LucideHouse,
  LucideImage,
  LucideInbox,
  LucideKeyRound,
  LucideLayoutDashboard,
  LucideListX,
  LucideLogOut,
  LucideMailCheck,
  LucideInfo,
  LucideMegaphone,
  LucideMenu,
  LucidePercent,
  LucidePlugZap,
  LucideReceipt,
  LucideScrollText,
  LucideSofa,
  LucideStore,
  LucideTruck,
  LucideUserRound,
  LucideUsers,
  LucideUsersRound,
} from '@lucide/angular';
import { BRAND } from '@hg/models';
import type { Permission } from '@hg/models';
import { ThemeToggle } from '@hg/ui';
import { AuthService } from '../core/auth.service';
import { IdleWatch } from '../core/idle-watch';
import { SentMessagesApi } from '../core/sent-messages.api';
import { NewCountBadge } from '../support/new-count-badge';
import { ChangePasswordDialog } from './change-password.dialog';

/** Signed-in layout: toolbar, side navigation (a drawer on phones), and the page (ADM-15). */
@Component({
  selector: 'hga-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatButtonModule,
    MatMenuModule,
    MatSidenavModule,
    MatToolbarModule,
    ThemeToggle,
    NewCountBadge,
    LucideBadgePercent,
    LucideBookOpen,
    LucideCircleQuestionMark,
    LucideCalendarClock,
    LucideFileSpreadsheet,
    LucideFileText,
    LucideFolderTree,
    LucideHouse,
    LucideImage,
    LucideInbox,
    LucideKeyRound,
    LucideLayoutDashboard,
    LucideActivity,
    LucideListX,
    LucideLogOut,
    LucideMailCheck,
    LucideInfo,
    LucideMegaphone,
    LucideMenu,
    LucidePercent,
    LucidePlugZap,
    LucideReceipt,
    LucideScrollText,
    LucideSofa,
    LucideStore,
    LucideTruck,
    LucideUserRound,
    LucideUsers,
    LucideUsersRound,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
})
export class Shell {
  protected readonly brand = BRAND.name;
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  /** The skip link moves the focus in code: a bare "#main" would resolve against <base href> and leave the screen. */
  protected skipToMain(event: Event) {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  protected readonly sentMessages = inject(SentMessagesApi);

  protected readonly isPhone = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 1023.98px)')
      .pipe(map((s) => s.matches)),
    { initialValue: false },
  );
  protected readonly canSeeAudit = computed(() => this.can('audit.view'));

  constructor() {
    // Warn before the idle logout (decision 53); a "remember this device" session has no limit and never warns.
    const idle = inject(IdleWatch);
    idle.start(this.auth.me()?.idleTimeoutMs ?? null);
    inject(DestroyRef).onDestroy(() => idle.stop());
    // The sent-messages page exists only while both providers are mocks: ask once whether the endpoint answers.
    if (this.can('orders.manage')) void this.sentMessages.probe();
  }

  protected can(permission: Permission): boolean {
    return this.auth.me()?.permissions.includes(permission) ?? false;
  }

  changePassword() {
    this.dialog.open(ChangePasswordDialog, { width: '440px', maxWidth: '95vw' });
  }

  async logout(everywhere = false) {
    await this.auth.logout(everywhere).catch(() => this.auth.clear());
    await this.router.navigateByUrl('/login');
  }
}
