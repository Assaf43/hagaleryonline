import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { HomeStripTile } from '@hg/models';
import { ResponsiveImage } from '../catalog/responsive-image';
import { HOME_COPY } from './home.copy';

/**
 * A strip of small furniture-type tiles at the top of the home page (D3): the "מבצעים" and "חדש באתר" tiles first
 * when the section asks for them, then the furniture types. It scrolls sideways on a narrow screen.
 */
@Component({
  selector: 'hg-home-category-strip',
  imports: [RouterLink, ResponsiveImage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav
      class="strip"
      [attr.aria-labelledby]="titleHe() ? headingId() : null"
      [attr.aria-label]="titleHe() ? null : copy.stripLabel"
    >
      @if (titleHe()) {
        <h2 class="visually-hidden" [id]="headingId()">{{ titleHe() }}</h2>
      }
      <ul class="tiles">
        @for (t of tiles(); track t.link) {
          <li>
            <a [routerLink]="t.link" class="tile">
              <span class="tile-media">
                @if (t.image; as img) {
                  <hg-responsive-image [image]="img" sizes="96px" fit="cover" [decorative]="true" />
                }
              </span>
              <span class="tile-name">{{ t.nameHe }}</span>
            </a>
          </li>
        }
      </ul>
    </nav>
  `,
  styles: `
    :host {
      display: block;
    }

    .strip {
      padding-block: var(--space-4) var(--space-2);
    }

    .tiles {
      list-style: none;
      margin: 0;
      padding: 0 0 var(--space-2);
      display: flex;
      gap: var(--space-4);
      overflow-x: auto;
      scroll-snap-type: x proximity;
      scrollbar-width: none;

      &::-webkit-scrollbar {
        display: none;
      }

      /* A mouse cannot swipe: keep a thin scrollbar so every tile stays reachable. */
      @media (hover: hover) and (pointer: fine) {
        scrollbar-width: thin;
      }

      li {
        flex: none;
        scroll-snap-align: start;
      }
    }

    .tile {
      display: grid;
      justify-items: center;
      gap: var(--space-2);
      inline-size: 84px;
      color: inherit;
      text-decoration: none;
      font-size: var(--font-small);
      font-weight: 600;
      text-align: center;

      &:hover .tile-name {
        text-decoration: underline;
      }

      &:focus-visible {
        outline: var(--focus-ring-width) solid var(--color-focus-ring);
        outline-offset: var(--focus-ring-offset);
      }
    }

    .tile-media {
      display: block;
      inline-size: 72px;
      block-size: 72px;
      border-radius: var(--radius-pill);
      overflow: hidden;
      background: var(--color-surface-alt);
    }

    @media (width >= 1024px) {
      .tiles {
        /* safe: centred while the tiles fit; once they overflow, the start stays reachable by scrolling. */
        justify-content: safe center;
        gap: var(--space-5);
      }

      .tile {
        inline-size: 104px;
      }

      .tile-media {
        inline-size: 88px;
        block-size: 88px;
      }
    }
  `,
})
export class HomeCategoryStrip {
  readonly tiles = input.required<HomeStripTile[]>();
  readonly titleHe = input<string | null>(null);
  readonly headingId = input('strip');
  protected readonly copy = HOME_COPY;
}
