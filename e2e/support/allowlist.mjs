/**
 * The a11y allow-list (`e2e/a11y-allowlist.json`): known axe violations that are accepted for now, one entry per
 * (rule, page) pair: `{ "rule": "color-contrast", "page": "store.home", "reason": "...", "removedBy": "9d-2" }`.
 * An entry whose rule no longer fires on its page is stale and fails the run, so the list only shrinks.
 */

const filled = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Problems of the allow-list; empty means it is valid.
 * @param {unknown} entries
 * @param {string[]} pageIds
 * @returns {string[]}
 */
export function checkAllowlist(entries, pageIds) {
  if (!Array.isArray(entries)) return ['the allow-list must be a JSON array'];
  const problems = [];
  const seen = new Set();
  entries.forEach((entry, i) => {
    if (typeof entry !== 'object' || entry === null) {
      problems.push(`entry ${i}: not an object`);
      return;
    }
    const missing = ['rule', 'page', 'reason', 'removedBy'].filter((key) => !filled(entry[key]));
    if (missing.length > 0) {
      problems.push(`entry ${i}: missing ${missing.join(', ')}`);
      return;
    }
    if (!pageIds.includes(entry.page)) {
      problems.push(`entry ${i}: unknown page "${entry.page}"`);
      return;
    }
    const key = `${entry.rule}\u0000${entry.page}`;
    if (seen.has(key)) problems.push(`entry ${i}: duplicate of rule "${entry.rule}" on "${entry.page}"`);
    seen.add(key);
  });
  return problems;
}

/**
 * Splits axe violations of one page into the failing ones (not allow-listed) and the stale entries (allow-listed for
 * this page, but their rule did not fire).
 * @template {{ id: string }} V
 * @param {V[]} violations
 * @param {string} pageId
 * @param {{ rule: string; page: string }[]} entries
 * @returns {{ failing: V[]; stale: typeof entries }}
 */
export function filterViolations(violations, pageId, entries) {
  const mine = entries.filter((e) => e.page === pageId);
  const allowed = new Set(mine.map((e) => e.rule));
  const fired = new Set(violations.map((v) => v.id));
  return {
    failing: violations.filter((v) => !allowed.has(v.id)),
    stale: mine.filter((e) => !fired.has(e.rule)),
  };
}
