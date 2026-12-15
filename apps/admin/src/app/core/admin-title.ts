import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { type RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { BRAND } from '@hg/models';

/** Tab titles "<screen> · ניהול NESTO", so a tab says which site and which screen it is (audit A-01). */
@Injectable()
export class AdminTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const screen = this.buildTitle(snapshot);
    const site = `ניהול ${BRAND.name}`;
    this.title.setTitle(screen ? `${screen} · ${site}` : site);
  }
}
