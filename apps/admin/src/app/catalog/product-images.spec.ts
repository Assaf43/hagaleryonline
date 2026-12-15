import { HttpEventType } from '@angular/common/http';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { of } from 'rxjs';
import type { AdminImage, ImageKindCode } from '@hg/models';
import { CatalogApi } from '../core/catalog.api';
import { ProductImages, SLOT_LABELS_HE } from './product-images';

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

describe('ProductImages slots (decision 117)', () => {
  let fixture: ComponentFixture<ProductImages>;
  let uploadImage: ReturnType<typeof vi.fn>;
  let reorderImages: ReturnType<typeof vi.fn>;
  const el = () => fixture.nativeElement as HTMLElement;
  const labels = () => [...el().querySelectorAll('.slot-label')].map((e) => e.textContent!.trim());

  function setup(images: AdminImage[]) {
    uploadImage = vi.fn((_id: number, _file: File, fields: { kind: ImageKindCode; colorCode: string | null }) =>
      of({ type: HttpEventType.Response, body: { ...img(99, fields.kind, fields.colorCode) } }),
    );
    reorderImages = vi.fn((_id: number, ids: number[]) =>
      Promise.resolve(ids.map((id) => fixture.componentInstance.images().find((i) => i.id === id)!)),
    );
    TestBed.configureTestingModule({
      providers: [{ provide: CatalogApi, useValue: { uploadImage, reorderImages } }],
    });
    fixture = TestBed.createComponent(ProductImages);
    fixture.componentRef.setInput('productId', 7);
    fixture.componentRef.setInput('canEdit', true);
    fixture.componentRef.setInput('colors', [{ code: 'gray', labelHe: 'אפור', hex: null, used: true }]);
    fixture.componentRef.setInput('images', images);
    fixture.detectChanges();
  }

  it('writes the purpose of every slot as text, with "חובה" when there is no clean photo', () => {
    setup([img(1, 'lifestyle')]);
    expect(labels()).toEqual([SLOT_LABELS_HE.slot1, SLOT_LABELS_HE.slot2, SLOT_LABELS_HE.extras]);
    expect(SLOT_LABELS_HE.slot1).toBe('1 · תמונת מוצר נקייה (חובה) – רקע בהיר, המוצר בלבד');
    expect(SLOT_LABELS_HE.slot2).toBe('2 · תמונה בחדר (מומלץ) – מוצגת במעבר עכבר');
    expect(SLOT_LABELS_HE.extras).toBe('3+ · תמונות נוספות');
    const required = el().querySelector('.required');
    expect(required?.textContent).toContain('חובה');
    // The kind is set by the slot: no "סוג" select anywhere.
    expect(el().textContent).not.toContain('סוג');
  });

  it('places the clean photo in slot 1 and the room photo in slot 2, per color group', () => {
    setup([img(1, 'lifestyle'), img(2, 'cutout'), img(3, 'lifestyle', 'gray')]);
    const groups = [...el().querySelectorAll('.group')];
    expect(groups.map((g) => g.querySelector('.group-title')!.textContent!.trim())).toEqual(['כל הצבעים', 'אפור']);
    const thumbs = (g: Element) => [...g.querySelectorAll('.thumb img')].map((i) => i.getAttribute('src'));
    expect(thumbs(groups[0]!)).toEqual(['/p/2-480.webp', '/p/1-480.webp']);
    expect(el().querySelector('.required')).toBeNull();
    expect(groups[1]!.querySelector('.warning')?.textContent).toContain('אין תמונה נקייה לצבע הזה');
  });

  it('a file uploaded into slot 2 is sent as a room photo', async () => {
    setup([img(2, 'cutout')]);
    const input = el().querySelector<HTMLInputElement>('input[type=file]')!;
    const click = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    const slot2Button = [...el().querySelectorAll('button')].find((b) => b.textContent!.includes('העלאת תמונה בחדר'))!;
    slot2Button.click();
    expect(click).toHaveBeenCalled();
    const file = new File([new Uint8Array(10)], 'room.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(uploadImage).toHaveBeenCalled());
    expect(uploadImage.mock.calls[0]![2]).toEqual({ colorCode: null, kind: 'lifestyle' });
  });
});
