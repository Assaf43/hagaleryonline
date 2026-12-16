import { widthBuckets } from './width-buckets.js';

/** Every product in scope and also matching: each inner list is one product's variant widths. */
const same = (widths: number[][]) => widthBuckets(widths, widths);

describe('widthBuckets (D4 width chips)', () => {
  it('gives nothing when every product has the same width', () => {
    expect(same([[200], [200], [200]])).toEqual([]);
  });

  it('gives nothing for an empty scope', () => {
    expect(same([])).toEqual([]);
  });

  it('cuts at the 25 / 50 / 75 % nearest-rank widths, the narrowest one never an edge', () => {
    expect(same([[150], [190], [230], [270]])).toEqual([
      { minWidth: null, maxWidth: 189, count: 1 },
      { minWidth: 190, maxWidth: 229, count: 1 },
      { minWidth: 230, maxWidth: null, count: 2 },
    ]);
  });

  it('rounds the edges to the nearest 10 cm', () => {
    expect(same([[154], [204], [233], [271]]).map((b) => [b.minWidth, b.maxWidth])).toEqual([
      [null, 199],
      [200, 229],
      [230, null],
    ]);
  });

  it('takes each product by its narrowest variant for the edges, and counts it in every bucket it has a width in', () => {
    expect(same([[160, 240], [150], [200], [250]])).toEqual([
      { minWidth: null, maxWidth: 159, count: 1 },
      { minWidth: 160, maxWidth: 199, count: 1 },
      { minWidth: 200, maxWidth: null, count: 3 },
    ]);
  });

  it('keeps the edges of the scope while the counts follow the other filters', () => {
    const scope = [[150], [190], [230], [270]];
    expect(widthBuckets(scope, [[], [190], [230], []])).toEqual([
      { minWidth: 190, maxWidth: 229, count: 1 },
      { minWidth: 230, maxWidth: null, count: 1 },
    ]);
  });

  it('leaves out empty buckets and needs at least two with products', () => {
    expect(widthBuckets([[150], [190], [230], [270]], [[150], [], [], []])).toEqual([]);
  });

  it('uses the same inclusive bounds as the minWidth / maxWidth filter', () => {
    // 189.5 is above the first chip's 189 and below the second's 190: like the filter, no chip holds it.
    expect(widthBuckets([[150], [190], [230], [270]], [[189.5], [190], [230], [150]])).toEqual([
      { minWidth: null, maxWidth: 189, count: 1 },
      { minWidth: 190, maxWidth: 229, count: 1 },
      { minWidth: 230, maxWidth: null, count: 1 },
    ]);
  });
});
