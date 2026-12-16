import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { HomeProductLayout, ProductCard as Card } from '@hg/models';
import { ProductCard } from '../catalog/product-card';
import { ProductRow } from '../catalog/product-row';
import { HOME_COPY } from './home.copy';

/** Products as a grid or a scrolling row (D3), with a "לכל המוצרים" link when the source has a listing page. */
@Component({
  selector: 'hg-home-products',
  imports: [RouterLink, ProductCard, ProductRow],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (layout() === 'row') {
      <div class="section">
        <hg-product-row [title]="titleHe()" [products]="items()" [link]="link()" [headingId]="headingId()" />
      </div>
    } @else {
      <section class="section" [attr.aria-labelledby]="titleHe() ? headingId() : null">
        @if (titleHe() || link()) {
          <div class="section-head">
            @if (titleHe()) {
              <h2 [id]="headingId()">{{ titleHe() }}</h2>
            }
            @if (link(); as l) {
              <a [routerLink]="l">{{ copy.allProducts }}</a>
            }
          </div>
        }
        <ul class="product-grid four">
          @for (p of items(); track p.slug) {
            <li><hg-product-card [product]="p" /></li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    :host {
      display: contents;
    }

    hg-product-row ::ng-deep .row {
      margin-block-start: 0;
    }

    .product-grid.four {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    @media (width >= 1024px) {
      .product-grid.four {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
    }
  `,
})
export class HomeProducts {
  readonly items = input.required<Card[]>();
  readonly titleHe = input<string | null>(null);
  readonly link = input<string | null>(null);
  readonly headingId = input('products');
  readonly layout = input<HomeProductLayout>('grid');
  protected readonly copy = HOME_COPY;
}
