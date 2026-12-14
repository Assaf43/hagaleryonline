import { ChangeDetectionStrategy, Component, DOCUMENT, inject, signal } from '@angular/core';
import { LucideMoon, LucideSun } from '@lucide/angular';
import { THEME_ATTRIBUTE, effectiveTheme, saveTheme, type Theme } from '@hg/theme';

/**
 * Light / dark switch (GEN-05). Both icons are rendered and CSS shows the right one,
 * so the server render never disagrees with the browser before the user has chosen.
 * A toggle button "מצב כהה", pressed while dark (audit A-02): the state is read from <html data-theme>.
 */
@Component({
  selector: 'hg-theme-toggle',
  imports: [LucideMoon, LucideSun],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="theme-toggle" aria-label="מצב כהה" [attr.aria-pressed]="dark()" (click)="toggle()">
      <svg lucideMoon class="icon-moon"></svg>
      <svg lucideSun class="icon-sun"></svg>
    </button>
  `,
  styleUrl: './theme-toggle.scss',
})
export class ThemeToggle {
  private readonly document = inject(DOCUMENT);
  protected readonly dark = signal(this.current() === 'dark');

  toggle(): void {
    const next = this.current() === 'dark' ? 'light' : 'dark';
    saveTheme(this.document, next);
    this.dark.set(next === 'dark');
  }

  private current(): Theme {
    return effectiveTheme(this.document.documentElement.getAttribute(THEME_ATTRIBUTE) as Theme | null);
  }
}
