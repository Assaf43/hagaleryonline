import type { ImageRef, ProductBadge } from '@hg/models';

/** One product photo in image order, already mapped to its public reference. */
export interface PhotoRow {
  kind: 'CUTOUT' | 'LIFESTYLE';
  /** Color value code, or null for a photo of every color (decision 62). */
  colorCode: string | null;
  ref: ImageRef;
}

/** What a card needs from a product's photos (decisions 115-116). */
export interface ProductPhotos {
  /** First clean product photo (CUTOUT) of the product, any color; null = the product is not shown. */
  image: ImageRef | null;
  /** Color of `image`, null when it is a photo of every color. */
  imageColor: string | null;
  /** Color code → first clean photo of that color. */
  colorImages: Map<string, ImageRef>;
  /** First room photo (LIFESTYLE) of every color (not linked to one). */
  roomImage: ImageRef | null;
  /** Color code → first room photo of that color. */
  colorRoomImages: Map<string, ImageRef>;
  /** First room photo of any color. */
  anyRoomImage: ImageRef | null;
}

/** Photos in image order (sort order, id) → the card photos. */
export function productPhotos(rows: readonly PhotoRow[]): ProductPhotos {
  const cutouts = rows.filter((r) => r.kind === 'CUTOUT');
  const rooms = rows.filter((r) => r.kind === 'LIFESTYLE');
  const perColor = (list: PhotoRow[]) => {
    const map = new Map<string, ImageRef>();
    for (const r of list) if (r.colorCode && !map.has(r.colorCode)) map.set(r.colorCode, r.ref);
    return map;
  };
  return {
    image: cutouts[0]?.ref ?? null,
    imageColor: cutouts[0]?.colorCode ?? null,
    colorImages: perColor(cutouts),
    roomImage: rooms.find((r) => r.colorCode === null)?.ref ?? null,
    colorRoomImages: perColor(rooms),
    anyRoomImage: rooms[0]?.ref ?? null,
  };
}

/**
 * Card photo and mouse-over photo. The photo: the clean photo of the first selected color that has one, else the
 * product's first clean photo (a color without its own falls back, decision 116 — never to a room photo). The
 * mouse-over photo: the room photo of the color that gave the photo, else the room photo of every color; a card that
 * stands for every color (no color picked, a photo of every color) may then use any room photo. A card showing one
 * color never shows another color's room photo.
 */
export function cardImages(
  p: ProductPhotos,
  selectedColors: Iterable<string> | undefined,
): { image: ImageRef | null; hoverImage: ImageRef | null } {
  for (const code of selectedColors ?? []) {
    const image = p.colorImages.get(code);
    if (image) return { image, hoverImage: p.colorRoomImages.get(code) ?? p.roomImage };
  }
  if (p.imageColor !== null) return { image: p.image, hoverImage: p.colorRoomImages.get(p.imageColor) ?? p.roomImage };
  return { image: p.image, hoverImage: p.roomImage ?? p.anyRoomImage };
}

/** Merchandising tags in display order (spec §6.4): "רב מכר" before "חדש". */
export function cardBadges(bestseller: boolean, isNew: boolean): ProductBadge[] {
  return [...(bestseller ? (['bestseller'] as const) : []), ...(isNew ? (['new'] as const) : [])];
}
