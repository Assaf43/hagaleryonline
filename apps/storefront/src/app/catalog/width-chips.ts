import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ProductSort, WidthBucket } from '@hg/models';
import { setRange, toUrlParams, type ListingState } from './listing-state';

/** One quick width chip (D4): its bounds, product count, whether the URL holds it, and the query its link sets. */
export interface WidthChip extends WidthBucket {
  current: boolean;
  params: Record<string, string>;
}

/**
 * The chips of a category / room page (spec §6.7): each link sets `minWidth` / `maxWidth` to its bounds and keeps the
 * other filters (back on page 1); the chip whose bounds the URL holds is current, and its link clears the width.
 */
export function widthChips(
  state: ListingState,
  buckets: WidthBucket[],
  defaultSort: ProductSort = 'recommended',
): WidthChip[] {
  const { min, max } = state.ranges.width;
  return buckets.map((b) => {
    const current = min === b.minWidth && max === b.maxWidth;
    const next = setRange(state, 'width', current ? { min: null, max: null } : { min: b.minWidth, max: b.maxWidth });
    return { ...b, current, params: toUrlParams(next, defaultSort) };
  });
}

/** Quick width chips above the products: real links, so they work in the server-rendered page too. */
@Component({
  selector: 'hg-width-chips',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (chips().length) {
      <div class="width-chips" role="group" aria-labelledby="width-chips-label">
        <span id="width-chips-label" class="label">רוחב</span>
        <ul>
          @for (c of chips(); track $index) {
            <li>
              <a
                class="chip"
                [routerLink]="[]"
                [queryParams]="c.params"
                [attr.aria-current]="c.current ? 'true' : null"
              >
                @if (c.minWidth === null) {
                  עד <bdi>{{ c.maxWidth }}</bdi> ס״מ
                } @else if (c.maxWidth === null) {
                  <bdi>{{ c.minWidth }}</bdi> ס״מ ומעלה
                } @else {
                  <bdi>{{ c.minWidth }}–{{ c.maxWidth }}</bdi> ס״מ
                }
                <span class="count num">{{ c.count }}</span>
              </a>
            </li>
          }
        </ul>
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }

    .width-chips {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      padding-block: var(--space-2);
    }

    .label {
      font-size: var(--font-small);
      font-weight: 600;
      color: var(--color-text-secondary);
    }

    ul {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      gap: var(--space-2);
      overflow-x: auto;
      scrollbar-width: none;
    }

    .chip {
      white-space: nowrap;
      text-decoration: none;
    }

    .count {
      color: var(--color-text-secondary);
      font-size: var(--font-caption);
    }
  `,
})
export class WidthChips {
  readonly chips = input.required<WidthChip[]>();
}
