import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { HomeRoomCard } from '@hg/models';
import { ResponsiveImage } from '../catalog/responsive-image';

/** One large card per room with products (D3): a room photo and the room's name, linking to the room page. */
@Component({
  selector: 'hg-home-room-cards',
  imports: [RouterLink, ResponsiveImage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="section" [attr.aria-labelledby]="titleHe() ? headingId() : null">
      @if (titleHe()) {
        <div class="section-head">
          <h2 [id]="headingId()">{{ titleHe() }}</h2>
        </div>
      }
      <ul class="cards">
        @for (r of rooms(); track r.slug) {
          <li>
            <a [routerLink]="['/room', r.slug]" class="card">
              <span class="media">
                @if (r.image; as img) {
                  <hg-responsive-image
                    [image]="img"
                    sizes="(width >= 1024px) 25vw, 50vw"
                    fit="cover"
                    [decorative]="true"
                  />
                }
              </span>
              <span class="name">{{ r.nameHe }}</span>
            </a>
          </li>
        }
      </ul>
    </section>
  `,
  styles: `
    :host {
      display: contents;
    }

    .cards {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-3);
    }

    .card {
      display: grid;
      gap: var(--space-2);
      color: inherit;
      text-decoration: none;
      font-size: var(--font-h3);
      font-weight: 700;

      &:hover .name {
        text-decoration: underline;
      }

      &:focus-visible {
        outline: var(--focus-ring-width) solid var(--color-focus-ring);
        outline-offset: var(--focus-ring-offset);
      }
    }

    .media {
      display: block;
      aspect-ratio: 4 / 5;
      overflow: hidden;
      border-radius: var(--media-radius);
      background: var(--color-surface-alt);
    }

    @media (width >= 1024px) {
      .cards {
        /* One row, one column per room (the menu shows every room with products, so the count varies). */
        grid-template-columns: none;
        grid-auto-flow: column;
        grid-auto-columns: minmax(0, 1fr);
        gap: var(--space-4);
      }
    }
  `,
})
export class HomeRoomCards {
  readonly rooms = input.required<HomeRoomCard[]>();
  readonly titleHe = input<string | null>(null);
  readonly headingId = input('room-cards');
}
