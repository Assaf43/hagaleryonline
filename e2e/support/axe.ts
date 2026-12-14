import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { checkAllowlist, filterViolations } from './allowlist.mjs';
import { PAGE_IDS } from './page-ids.mjs';
import { PROJECT_NAMES } from './target.mjs';

/** WCAG 2.0 / 2.1 A + AA and 2.2 AA (IS 5568), exactly as the 9d spec lists them. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

interface AllowEntry {
  rule: string;
  page: string;
  reason: string;
  removedBy: string;
  projects?: string[];
}

let allowlist: AllowEntry[] | undefined;
function loadAllowlist(): AllowEntry[] {
  if (allowlist) return allowlist;
  const entries: unknown = JSON.parse(readFileSync(join(import.meta.dirname, '../a11y-allowlist.json'), 'utf8'));
  const problems = checkAllowlist(entries, PAGE_IDS, PROJECT_NAMES);
  if (problems.length > 0) throw new Error(`e2e/a11y-allowlist.json: ${problems.join('; ')}`);
  allowlist = entries as AllowEntry[];
  return allowlist;
}

type Violation = { id: string; impact?: string | null; help: string; nodes: { target: unknown[] }[] };

/** One line per violation: rule, impact, node count, help and the first three targets. */
export const describeViolation = (v: Violation) => {
  const targets = v.nodes
    .slice(0, 3)
    .map((n) => n.target.map(String).join(' '))
    .join(' | ');
  return `${v.id} [${v.impact ?? 'n/a'}] ×${v.nodes.length}: ${v.help} — ${targets}`;
};

/**
 * Runs axe on the open page with the WCAG tags, drops the allow-listed (rule, page) pairs, and fails on anything
 * left or on an allow-list entry of this page whose rule no longer fires. The full result is attached to the report.
 */
export async function expectNoViolations(page: Page, pageId: string, testInfo: TestInfo): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  await testInfo.attach('axe-violations.json', {
    body: JSON.stringify(
      results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 5).map((n) => n.target),
      })),
      null,
      2,
    ),
    contentType: 'application/json',
  });
  const { failing, stale } = filterViolations(results.violations, pageId, loadAllowlist(), testInfo.project.name);
  expect(failing.map(describeViolation), `axe violations on ${pageId}`).toEqual([]);
  expect(
    stale.map(
      (e) =>
        `${e.rule} (allow-listed for ${e.page}, did not fire in ${testInfo.project.name}: remove the entry or narrow its projects)`,
    ),
    `stale allow-list entries for ${pageId}`,
  ).toEqual([]);
}
