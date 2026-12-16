import type { Prisma } from '../generated/prisma/client.js';
import type { DemoData, DemoHeaderChange, DemoState } from './demo-types.js';

type Tx = Prisma.TransactionClient;
type Row = { id: number; slug: string; introHe: string | null; headerImageId: number | null };

async function rowOf(tx: Tx, table: 'room' | 'category', slug: string): Promise<Row | null> {
  const select = { id: true, slug: true, introHe: true, headerImageId: true } as const;
  return table === 'room'
    ? tx.room.findUnique({ where: { slug }, select })
    : tx.category.findUnique({ where: { slug }, select });
}

async function write(tx: Tx, table: 'room' | 'category', id: number, data: DemoHeaderChange['after']): Promise<void> {
  if (table === 'room') await tx.room.update({ where: { id }, data });
  else await tx.category.update({ where: { id }, data });
}

/**
 * The header part of `load` (D4), after the content photos exist (`imageIds`: photo id → content image row). Each
 * header's row keeps its previous values in the returned changes, so `remove` can put them back.
 */
export async function loadHeaders(tx: Tx, data: DemoData, imageIds: Map<string, number>): Promise<DemoHeaderChange[]> {
  const changes: DemoHeaderChange[] = [];
  for (const h of data.headers) {
    const row = await rowOf(tx, h.table, h.slug);
    if (!row) throw new Error(`Demo header: ${h.table} ${h.slug} does not exist`);
    const headerImageId = h.photo === undefined ? null : imageIds.get(h.photo);
    if (headerImageId === undefined) throw new Error(`Demo header ${h.slug}: photo ${h.photo} was not stored`);
    const after = { introHe: h.introHe, headerImageId };
    await write(tx, h.table, row.id, after);
    changes.push({
      table: h.table,
      id: row.id,
      slug: h.slug,
      before: { introHe: row.introHe, headerImageId: row.headerImageId },
      after,
    });
  }
  return changes;
}

/**
 * The header part of `remove` (D4), before the content photos go. With the state file: each row gets its earlier
 * values back while it still holds what `load` wrote (a row edited since is kept and reported). Without it: rows that
 * still show a demo intro are cleared (their earlier values are unknown). Returns how many rows were changed.
 */
export async function removeHeaders(tx: Tx, data: DemoData, state: DemoState | null, kept: string[]): Promise<number> {
  let restored = 0;
  if (state?.headers) {
    for (const change of state.headers) {
      const row = await rowOf(tx, change.table, change.slug);
      if (!row || row.id !== change.id) continue;
      if (row.introHe !== change.after.introHe || row.headerImageId !== change.after.headerImageId) {
        kept.push(`${change.table} ${change.slug} header (changed after load)`);
        continue;
      }
      await write(tx, change.table, row.id, change.before);
      restored++;
    }
    return restored;
  }
  for (const h of data.headers) {
    const row = await rowOf(tx, h.table, h.slug);
    if (!row || row.introHe !== h.introHe) continue;
    await write(tx, h.table, row.id, { introHe: null, headerImageId: null });
    restored++;
  }
  return restored;
}
