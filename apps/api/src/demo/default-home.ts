import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { HomeSectionKind } from '@hg/models';
import { KIND } from '../content/home/home-config.js';
import type { DemoPreviousHomeSection } from './demo-types.js';

/**
 * The migration that created `home_sections` also inserted the default rows (decision 98: "the page never starts
 * empty"); design round D3 replaced them (`20261217100100_home_d3_default`, decision 120), and that INSERT is the
 * default now. `remove` without a usable state file restores exactly those rows, read from that migration, so there is
 * one source of them. The migration folder ships in the production image next to `dist/` (`apps/api/prisma`).
 */
export const HOME_MIGRATION = resolve(
  import.meta.dirname,
  '../../prisma/migrations/20261217100100_home_d3_default/migration.sql',
);

/** One `(id, sort_order, 'kind', title, visible, 'config', CURRENT_TIMESTAMP)` tuple of the INSERT. */
const ROW =
  /^\s*\(\d+,\s*(\d+),\s*'(\w+)',\s*(NULL|'[^']*'),\s*(true|false),\s*'([^']*)',\s*CURRENT_TIMESTAMP\)[,\s]*$/;

/** The default home rows, in page order; throws when the migration cannot be read as expected. */
export function defaultHomeSections(sql: string = readFileSync(HOME_MIGRATION, 'utf8')): DemoPreviousHomeSection[] {
  const insert = /INSERT INTO "home_sections"[^\n]*\nVALUES\n([\s\S]*?)\nON CONFLICT/.exec(
    sql.replaceAll('\r\n', '\n'),
  );
  if (!insert) throw new Error(`No default home rows found in ${HOME_MIGRATION}`);
  const kinds = new Set<string>(Object.values(KIND));
  const rows = insert[1]!.split('\n').map((line) => {
    const m = ROW.exec(line);
    if (!m || !kinds.has(m[2]!)) throw new Error(`Unreadable default home row in ${HOME_MIGRATION}: ${line}`);
    return {
      sortOrder: Number(m[1]),
      kind: m[2] as HomeSectionKind,
      titleHe: m[3] === 'NULL' ? null : m[3]!.slice(1, -1),
      visible: m[4] === 'true',
      config: JSON.parse(m[5]!) as unknown,
    };
  });
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}
