import type { AdminCategory } from '@hg/models';
import { categoryOptions } from './home-section.dialog';

const cat = (id: number, nameHe: string, parentId: number | null, sortOrder: number, active = true): AdminCategory => ({
  id,
  slug: `c${id}`,
  nameHe,
  parentId,
  sortOrder,
  active,
  attributeCodes: [],
  introHe: null,
  headerImage: null,
  productCount: 0,
});

describe('categoryOptions', () => {
  it('lists each parent followed by its own sub-categories, whatever the flat sort order', () => {
    // Sorted by sort order across levels, as the API sends it: sub-categories interleave with other parents.
    const list = [
      cat(1, 'ספות', null, 1),
      cat(10, 'ספות דו-מושביות', 1, 1),
      cat(2, 'כורסאות', null, 2),
      cat(11, 'ספות פינתיות', 1, 3),
      cat(3, 'מיטות', null, 4, false),
    ];
    expect(categoryOptions(list)).toEqual([
      { id: 1, label: 'ספות' },
      { id: 10, label: '– ספות דו-מושביות' },
      { id: 11, label: '– ספות פינתיות' },
      { id: 2, label: 'כורסאות' },
      { id: 3, label: 'מיטות (מוסתרת)' },
    ]);
  });

  it('keeps a category whose parent is missing from the list as a top-level one', () => {
    expect(categoryOptions([cat(5, 'יתום', 99, 1)])).toEqual([{ id: 5, label: 'יתום' }]);
  });
});
