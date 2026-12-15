// Pure helpers of the flicker measurement (e2e/perf/flicker.mjs), kept apart so scripts/perf-timeline.spec.mjs can
// test them without a browser.

/**
 * Where a step's <main> timeline starts, in the document's performance.now(). A full load counts from navigation
 * start (0). An in-app step counts from the tap when the action recorded one (mobile category: the drawer opens
 * first), else from the step start; the time spent before the tap is reported as `actionOffsetMs`.
 * @param {{ fullLoad: boolean, stepNow: number, tapNow?: number }} at
 * @returns {{ since: number, actionOffsetMs: number }}
 */
export function stepOrigin({ fullLoad, stepNow, tapNow }) {
  if (fullLoad) return { since: 0, actionOffsetMs: 0 };
  if (tapNow === undefined) return { since: stepNow, actionOffsetMs: 0 };
  return { since: tapNow, actionOffsetMs: Math.round(tapNow - stepNow) };
}

/**
 * Main timeline summary: how long <main> held no page content after the action (almost no text, or no photo and no
 * product link yet — a listing shows its heading before the cards arrive).
 * @param {{ t: number, text: number, imgs: number, cards: number }[]} timeline
 * @param {number} since
 */
export function mainGaps(timeline, since) {
  const rows = timeline.filter((r) => r.t >= since);
  const gaps = [];
  let start = null;
  for (const r of rows) {
    const empty = r.text < 40 || (r.imgs === 0 && r.cards === 0);
    if (empty && start === null) start = r.t;
    if (!empty && start !== null) {
      gaps.push({ from: start - since, to: r.t - since });
      start = null;
    }
  }
  if (start !== null) gaps.push({ from: start - since, to: null });
  return gaps;
}
