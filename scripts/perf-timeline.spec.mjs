// 9d-1 minor: on mobile the category step opens the drawer before tapping the link, so its <main> timeline counted
// from the drawer opening. The timeline origin is now the tap, with the drawer time kept as a separate offset.
import { describe, expect, it } from 'vitest';
import { mainGaps, stepOrigin } from '../e2e/perf/timeline.mjs';

const row = (t, text = 500, imgs = 1, cards = 1) => ({ t, text, imgs, cards });

describe('flicker timeline', () => {
  it('an in-app step counts from the tap when there is one, and keeps the drawer time as an offset', () => {
    expect(stepOrigin({ fullLoad: false, stepNow: 1000, tapNow: 1450 })).toEqual({ since: 1450, actionOffsetMs: 450 });
    expect(stepOrigin({ fullLoad: false, stepNow: 1000 })).toEqual({ since: 1000, actionOffsetMs: 0 });
    expect(stepOrigin({ fullLoad: true, stepNow: 1000, tapNow: 1450 })).toEqual({ since: 0, actionOffsetMs: 0 });
  });

  it('gaps are measured from the origin', () => {
    const timeline = [row(1000), row(1200), row(1500, 10, 0, 0), row(1700)];
    expect(mainGaps(timeline, 1450)).toEqual([{ from: 50, to: 250 }]);
    expect(mainGaps([row(10, 0, 0, 0)], 0)).toEqual([{ from: 10, to: null }]);
  });
});
