import type { ImageRef } from '@hg/models';
import { cardBadges, cardImages, productPhotos, type PhotoRow } from './card-images.js';

const ref = (id: number): ImageRef =>
  ({
    url: `/p/${id}.webp`,
    altHe: `photo ${id}`,
    srcset: null,
    avifSrcset: null,
    width: null,
    height: null,
  }) as unknown as ImageRef;
const row = (id: number, kind: PhotoRow['kind'], colorCode: string | null = null): PhotoRow => ({
  kind,
  colorCode,
  ref: ref(id),
});
const url = (r: ImageRef | null) => r?.url ?? null;

describe('productPhotos (decision 116)', () => {
  it('takes the first clean photo as the card photo and the first room photo for every color as the hover photo', () => {
    const p = productPhotos([row(1, 'LIFESTYLE'), row(2, 'CUTOUT')]);
    expect(url(p.image)).toBe('/p/2.webp');
    expect(url(p.roomImage)).toBe('/p/1.webp');
  });

  it('has no card photo when every photo is a room photo (the product is not shown)', () => {
    expect(productPhotos([row(1, 'LIFESTYLE'), row(2, 'LIFESTYLE')]).image).toBeNull();
  });
});

describe('cardImages (decisions 115-116)', () => {
  const grey = productPhotos([row(3, 'CUTOUT', 'grey'), row(4, 'LIFESTYLE', 'grey')]);

  it('shows a product whose only clean photos are linked to a color, with that color room photo on hover', () => {
    const c = cardImages(grey, undefined);
    expect([url(c.image), url(c.hoverImage)]).toEqual(['/p/3.webp', '/p/4.webp']);
  });

  it('falls back to the product clean photo for a color without its own, never to a room photo', () => {
    const c = cardImages(grey, ['beige']);
    expect([url(c.image), url(c.hoverImage)]).toEqual(['/p/3.webp', '/p/4.webp']);
  });

  it('never shows another color room photo on hover', () => {
    const p = productPhotos([row(3, 'CUTOUT', 'grey'), row(4, 'LIFESTYLE', 'grey'), row(5, 'CUTOUT', 'beige')]);
    const c = cardImages(p, ['beige']);
    expect([url(c.image), url(c.hoverImage)]).toEqual(['/p/5.webp', null]);
  });

  it('a card for every color may use a room photo of one color', () => {
    const p = productPhotos([row(8, 'LIFESTYLE', 'beige'), row(9, 'CUTOUT')]);
    expect(url(cardImages(p, undefined).hoverImage)).toBe('/p/8.webp');
    expect(url(cardImages(p, ['grey']).hoverImage)).toBe('/p/8.webp');
  });

  it('uses the room photo of every color when the chosen color has none', () => {
    const p = productPhotos([row(5, 'CUTOUT', 'beige'), row(6, 'LIFESTYLE'), row(7, 'CUTOUT')]);
    expect(url(cardImages(p, ['beige']).hoverImage)).toBe('/p/6.webp');
    expect(url(cardImages(p, ['beige', 'grey']).image)).toBe('/p/5.webp');
  });
});

describe('cardBadges', () => {
  it('lists bestseller before new', () => {
    expect(cardBadges(true, true)).toEqual(['bestseller', 'new']);
    expect(cardBadges(false, true)).toEqual(['new']);
    expect(cardBadges(false, false)).toEqual([]);
  });
});
