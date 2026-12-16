import type { WidthBucket } from '@hg/models';

/** Quantiles that cut the scope's widths into at most four chips. */
const CUTS = [0.25, 0.5, 0.75];

/**
 * Quick width chips of a category or room page (D4, spec §6.7). `scope` holds the shown variants' widths (cm) of every
 * product in the page's scope, before any filter; `matching` the widths of the variants that pass every filter except
 * width, one list per product (a product that fails another filter has an empty list).
 *
 * The edges come from the scope only, so the chips do not move while the shopper filters: each product counts once by
 * its narrowest variant, and the 25 / 50 / 75 % nearest-rank widths, rounded to 10 cm, become edges when they lie
 * above the narrowest product. A chip's count is the number of products with a matching variant inside its bounds,
 * which are inclusive like the `minWidth` / `maxWidth` filter the chip sets. Empty chips are left out; fewer than two
 * chips with products → none.
 */
export function widthBuckets(scope: number[][], matching: number[][]): WidthBucket[] {
  const narrowest = scope.filter((w) => w.length > 0).map((w) => Math.min(...w));
  if (narrowest.length === 0) return [];
  narrowest.sort((a, b) => a - b);
  const min = narrowest[0];
  const max = narrowest[narrowest.length - 1];

  const edges = [
    ...new Set(CUTS.map((p) => Math.round(narrowest[Math.ceil(p * narrowest.length) - 1] / 10) * 10)),
  ].filter((e) => e > min && e <= max);

  const bounds: Array<[number | null, number | null]> = [];
  let lower: number | null = null;
  for (const edge of edges) {
    bounds.push([lower, edge - 1]);
    lower = edge;
  }
  bounds.push([lower, null]);
  if (bounds.length < 2) return [];

  const buckets = bounds
    .map(([minWidth, maxWidth]) => ({
      minWidth,
      maxWidth,
      count: matching.filter((widths) =>
        widths.some((w) => (minWidth === null || w >= minWidth) && (maxWidth === null || w <= maxWidth)),
      ).length,
    }))
    .filter((b) => b.count > 0);
  return buckets.length >= 2 ? buckets : [];
}
