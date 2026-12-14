import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Prisma } from '../generated/prisma/client.js';
import type { DemoState } from './demo-types.js';

/**
 * One `load` / `remove` at a time per database (a transaction-level advisory lock). The two-int form has its own key
 * space, so it can never collide with the app's single-key `hashtext(...)` locks (orders, marketing).
 */
export const DEMO_LOCK = [114, 1] as const;

/** The run's state file, next to the downloaded photos (spec §6). */
export const STATE_FILE = 'state.json';

export const statePath = (dir: string) => join(dir, STATE_FILE);

/** The state written by the last `load`, or null when there is none (or it is not a version-1 state). */
export async function readState(dir: string): Promise<DemoState | null> {
  let text: string;
  try {
    text = await readFile(statePath(dir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const parsed = JSON.parse(text) as Partial<DemoState> | null;
  return parsed && parsed.version === 1 ? (parsed as DemoState) : null;
}

/** Written under a temp name, then renamed, so a crash never leaves half a file. */
export async function writeState(dir: string, state: DemoState): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = `${statePath(dir)}.part`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, statePath(dir));
}

/**
 * Which database a state file belongs to: `<current_database()>:<finished_at of the oldest migration, ISO>`. The name
 * alone is the same on every developer's machine; the first migration's time tells two databases of that name apart.
 */
export async function databaseFingerprint(tx: Prisma.TransactionClient): Promise<string> {
  const [row] = await tx.$queryRaw<{ db: string; first: Date | null }[]>`
    SELECT current_database() AS db,
           (SELECT min(finished_at) FROM _prisma_migrations) AS first`;
  return `${row!.db}:${row!.first ? row!.first.toISOString() : 'none'}`;
}
