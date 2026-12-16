import type { AdminImage, ImageKindCode } from '@hg/models';

/**
 * Numbered photo slots (decision 117), per color group ("כל הצבעים" first, then each color with photos). The slots
 * follow the photo kind, so a label moves with its photo:
 *   slot 1 = the group's first clean product photo (CUTOUT) — the card photo, required for the product to be shown;
 *   slot 2 = the group's first room photo (LIFESTYLE) — the card's mouse-over photo, recommended;
 *   "3+"   = every other photo of the group, in order.
 * The stored order is kept as [slot 1, slot 2, ...rest] in each group, so the product page opens on the clean photo.
 */
export interface PhotoGroup {
  colorCode: string | null;
  slot1: AdminImage | null;
  slot2: AdminImage | null;
  extras: AdminImage[];
}

export type SlotTarget = 'slot1' | 'slot2';

/** The kind a slot gives its photo: slot 1 is the clean photo, slot 2 and "3+" are room / extra photos. */
export const SLOT_KIND: Record<SlotTarget | 'extra', ImageKindCode> = {
  slot1: 'cutout',
  slot2: 'lifestyle',
  extra: 'lifestyle',
};

/** One group from its photos in their stored order. */
function group(colorCode: string | null, images: AdminImage[]): PhotoGroup {
  const slot1 = images.find((i) => i.kind === 'cutout') ?? null;
  const slot2 = images.find((i) => i.kind === 'lifestyle') ?? null;
  return { colorCode, slot1, slot2, extras: images.filter((i) => i !== slot1 && i !== slot2) };
}

/**
 * The groups of `images` (stored order): "כל הצבעים" always, then the colors in `colorOrder` that have photos, then any
 * other color with photos.
 */
export function photoGroups(images: AdminImage[], colorOrder: string[] = []): PhotoGroup[] {
  const codes = [...new Set(images.map((i) => i.colorCode).filter((c): c is string => c !== null))];
  const rank = (c: string) => (colorOrder.includes(c) ? colorOrder.indexOf(c) : colorOrder.length);
  codes.sort((a, b) => rank(a) - rank(b));
  return [null, ...codes].map((code) =>
    group(
      code,
      images.filter((i) => i.colorCode === code),
    ),
  );
}

export const groupImages = (g: PhotoGroup): AdminImage[] =>
  [g.slot1, g.slot2, ...g.extras].filter((i): i is AdminImage => i !== null);

/** Photo ids in the order to store: group by group, slot 1, slot 2, then the rest. */
export function normalizedOrder(groups: PhotoGroup[]): number[] {
  return groups.flatMap((g) => groupImages(g).map((i) => i.id));
}

/** What moving a photo into a slot takes: a plain reorder, a kind change to confirm, or a refusal. */
export type SlotMove =
  { kind: 'reorder' } | { kind: 'confirm-kind'; to: ImageKindCode } | { kind: 'refused'; reason: 'last_clean' };

/** Moving `image` into `target` of its group. The product's last clean photo cannot become a room photo. */
export function planMove(all: AdminImage[], image: AdminImage, target: SlotTarget): SlotMove {
  const to = SLOT_KIND[target];
  if (image.kind === to) return { kind: 'reorder' };
  if (image.kind === 'cutout' && all.filter((i) => i.kind === 'cutout').length === 1)
    return { kind: 'refused', reason: 'last_clean' };
  return { kind: 'confirm-kind', to };
}

/**
 * The photos after moving `imageId` into `target` (its kind set to the slot's): it goes to the front of its group, so it
 * becomes the group's first photo of that kind; the photo that held the slot moves to "3+" and keeps its kind.
 */
export function applyMove(all: AdminImage[], imageId: number, target: SlotTarget): AdminImage[] {
  const moved = all.find((i) => i.id === imageId);
  if (!moved) return all;
  const changed: AdminImage = { ...moved, kind: SLOT_KIND[target] };
  const rest = all.filter((i) => i.id !== imageId);
  const firstOfGroup = rest.findIndex((i) => i.colorCode === moved.colorCode);
  const at = firstOfGroup === -1 ? rest.length : firstOfGroup;
  return [...rest.slice(0, at), changed, ...rest.slice(at)];
}

/** Reorders the "3+" photos of a group: `from` / `to` are indexes in `extras`. */
export function moveExtra(all: AdminImage[], g: PhotoGroup, from: number, to: number): AdminImage[] {
  if (to < 0 || to >= g.extras.length || from === to) return all;
  const extras = [...g.extras];
  const [item] = extras.splice(from, 1);
  extras.splice(to, 0, item!);
  const ordered = [g.slot1, g.slot2, ...extras].filter((i): i is AdminImage => i !== null);
  const others = all.filter((i) => i.colorCode !== g.colorCode);
  return [...others, ...ordered];
}

/** Kind of the next photo uploaded into a group without a chosen slot: fills slot 1, then slot 2, then "3+". */
export function nextUploadKind(g: PhotoGroup): ImageKindCode {
  return g.slot1 ? SLOT_KIND.slot2 : SLOT_KIND.slot1;
}

/** Stored order of `images` once regrouped (the order the admin sends after any change). */
export function storedOrder(images: AdminImage[], colorOrder: string[] = []): number[] {
  return normalizedOrder(photoGroups(images, colorOrder));
}
