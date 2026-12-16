import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import type { AdminCategory, AdminRoom } from '@hg/models';
import { CatalogApi } from '../core/catalog.api';
import { ContentImageField } from '../content/content-image-field';
import { CategoryDialog, HEADER_IMAGE_UPLOAD_URL, RoomDialog } from './structure-dialogs';

const photo = { id: 9, image: { url: '/media/content/h-480.webp', altHe: '' } };
const category: AdminCategory = {
  id: 1,
  slug: 'sofas',
  nameHe: 'ספות',
  parentId: null,
  sortOrder: 0,
  active: true,
  attributeCodes: [],
  introHe: 'ספות לכל סלון',
  headerImage: photo,
  productCount: 4,
};
const room: AdminRoom = {
  id: 2,
  slug: 'bedroom',
  nameHe: 'חדר שינה',
  sortOrder: 1,
  active: true,
  introHe: null,
  headerImage: null,
  productCount: 3,
};

describe('category and room dialogs: page header (D4)', () => {
  let saved: { kind: string; id: number | null; input: Record<string, unknown> }[];

  function setup<T>(component: Type<T>, data: unknown) {
    saved = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close: () => undefined } },
        {
          provide: CatalogApi,
          useValue: {
            saveCategory: async (id: number | null, input: Record<string, unknown>) =>
              saved.push({ kind: 'category', id, input }),
            saveRoom: async (id: number | null, input: Record<string, unknown>) =>
              saved.push({ kind: 'room', id, input }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('the category dialog shows the intro with a counter and the photo, and saves both', async () => {
    const { fixture, el } = setup(CategoryDialog, { category, categories: [category], attributes: [] });
    await fixture.whenStable();
    const textarea = el.querySelector<HTMLTextAreaElement>('textarea[name="introHe"]')!;
    expect(textarea.value).toBe('ספות לכל סלון');
    expect(textarea.getAttribute('maxlength')).toBe('300');
    expect(el.textContent).toContain('13/300');
    expect(el.textContent).toContain('תמונת כותרת');
    expect(el.querySelector('hga-content-image-field img.preview')!.getAttribute('src')).toBe(photo.image.url);

    await (fixture.componentInstance as CategoryDialog).save();
    expect(saved[0].input).toMatchObject({ introHe: 'ספות לכל סלון', headerImageId: 9 });
  });

  it('the room dialog sends null for an empty intro and no photo', async () => {
    const { fixture, el } = setup(RoomDialog, room);
    await fixture.whenStable();
    expect(el.querySelector('textarea[name="introHe"]')).not.toBeNull();
    await (fixture.componentInstance as RoomDialog).save();
    expect(saved[0]).toMatchObject({ kind: 'room', id: 2, input: { introHe: null, headerImageId: null } });
  });

  it('uploads the header photo through the catalog route', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(ContentImageField);
    fixture.componentRef.setInput('label', 'תמונת כותרת');
    fixture.componentRef.setInput('uploadUrl', HEADER_IMAGE_UPLOAD_URL);
    fixture.detectChanges();
    const done = fixture.componentInstance.upload(new File(['x'], 'h.jpg', { type: 'image/jpeg' }));
    TestBed.inject(HttpTestingController).expectOne(HEADER_IMAGE_UPLOAD_URL).flush(photo);
    await done;
    expect(fixture.componentInstance.value()).toEqual(photo);
  });
});
