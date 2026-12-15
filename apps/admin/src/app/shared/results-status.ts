/** Hebrew wording for a list's result count. */
export interface ResultWords {
  none: string;
  one: string;
  many: (count: number) => string;
}

/**
 * The text of a list page's always-present status line (admin pass 9d-2, WCAG 4.1.3): a screen reader hears how
 * many rows a search or filter found. Empty until the first answer.
 */
export function resultsStatus(total: number | null | undefined, words: ResultWords): string {
  if (total == null) return '';
  return total === 0 ? words.none : total === 1 ? words.one : words.many(total);
}
