import type { AdminImage, ImageKindCode } from '@hg/models';
import { applyMove, moveExtra, nextUploadKind, photoGroups, planMove, storedOrder } from './photo-slots';

const img = (id: number, kind: ImageKindCode, colorCode: string | null = null): AdminImage => ({
  id,
  url: `/p/${id}.webp`,
  thumbUrl: `/p/${id}-480.webp`,
  colorCode,
  altHe: `תמונה ${id}`,
  kind,
  width: 1000,
  height: 1000,
});
const ids = (list: (AdminImage | null)[]) => list.map((i) => i?.id ?? null);

describe('photo slots (decision 117)', () => {
  const images = [img(1, 'lifestyle'), img(2, 'cutout'), img(3, 'cutout', 'gray'), img(4, 'lifestyle')];

  it('groups by color, "כל הצבעים" first; slot 1 = first clean photo, slot 2 = first room photo', () => {
    const [all, gray] = photoGroups(images, ['gray']);
    expect([all!.colorCode, ids([all!.slot1, all!.slot2]), ids(all!.extras)]).toEqual([null, [2, 1], [4]]);
    expect([gray!.colorCode, ids([gray!.slot1, gray!.slot2]), ids(gray!.extras)]).toEqual(['gray', [3, null], []]);
    expect(storedOrder(images, ['gray'])).toEqual([2, 1, 4, 3]);
  });

  it('always shows "כל הצבעים", even without photos', () => {
    expect(photoGroups([img(5, 'cutout', 'beige')]).map((g) => g.colorCode)).toEqual([null, 'beige']);
  });

  it('a room photo into slot 1 asks to become the clean photo; the old clean photo moves to "3+"', () => {
    expect(planMove(images, images[0]!, 'slot1')).toEqual({ kind: 'confirm-kind', to: 'cutout' });
    const after = applyMove(images, 1, 'slot1');
    const [all] = photoGroups(after);
    expect(ids([all!.slot1, all!.slot2])).toEqual([1, 4]);
    expect(ids(all!.extras)).toEqual([2]);
    expect(all!.slot1!.kind).toBe('cutout');
  });

  it('the last clean photo cannot become a room photo; with another clean photo it asks', () => {
    const one = [img(1, 'lifestyle'), img(2, 'cutout')];
    expect(planMove(one, one[1]!, 'slot2')).toEqual({ kind: 'refused', reason: 'last_clean' });
    expect(planMove(images, images[1]!, 'slot2')).toEqual({ kind: 'confirm-kind', to: 'lifestyle' });
  });

  it('a room photo from "3+" into slot 2 only reorders', () => {
    expect(planMove(images, images[3]!, 'slot2')).toEqual({ kind: 'reorder' });
    const [all] = photoGroups(applyMove(images, 4, 'slot2'));
    expect(ids([all!.slot1, all!.slot2, ...all!.extras])).toEqual([2, 4, 1]);
  });

  it('reorders "3+" photos inside their group only', () => {
    const list = [
      img(2, 'cutout'),
      img(1, 'lifestyle'),
      img(4, 'lifestyle'),
      img(6, 'lifestyle'),
      img(3, 'cutout', 'gray'),
    ];
    const [all] = photoGroups(list);
    expect(storedOrder(moveExtra(list, all!, 1, 0))).toEqual([2, 1, 6, 4, 3]);
  });

  it('uploads fill slot 1, then slot 2, then "3+"', () => {
    expect(nextUploadKind(photoGroups([])[0]!)).toBe('cutout');
    expect(nextUploadKind(photoGroups([img(2, 'cutout')])[0]!)).toBe('lifestyle');
    expect(nextUploadKind(photoGroups([img(2, 'cutout'), img(1, 'lifestyle')])[0]!)).toBe('lifestyle');
  });
});
