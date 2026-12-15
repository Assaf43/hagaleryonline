import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, model, signal } from '@angular/core';
import { HttpEventType } from '@angular/common/http';
import { CdkDrag, CdkDragHandle, CdkDropList, type CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  LucideCamera,
  LucideChevronLeft,
  LucideChevronRight,
  LucideGripVertical,
  LucideImagePlus,
  LucideTrash2,
} from '@lucide/angular';
import { IMAGE_UPLOAD, type AdminImage, type AdminImageInput, type ImageKindCode } from '@hg/models';
import { CatalogApi } from '../core/catalog.api';
import { IMAGE_PROBLEMS, errorMessage } from '../core/errors';
import {
  applyMove,
  moveExtra,
  nextUploadKind,
  photoGroups,
  planMove,
  SLOT_KIND,
  storedOrder,
  type PhotoGroup,
  type SlotTarget,
} from './photo-slots';

export interface ColorOption {
  code: string;
  labelHe: string;
  hex: string | null;
  /** One of the product's variants has this color. */
  used: boolean;
}

interface Upload {
  key: number;
  name: string;
  percent: number;
  error: string;
}

let nextUpload = 1;

/** Where the next picked files go: a slot of a color group, or (null) the drop zone's color, slots in order. */
interface UploadTarget {
  colorCode: string | null;
  slot: SlotTarget | 'extra';
}

/** Slot headings (decision 117), real text above each slot. */
export const SLOT_LABELS_HE = {
  slot1: '1 · תמונת מוצר נקייה (חובה) – רקע בהיר, המוצר בלבד',
  slot1Color: '1 · תמונת מוצר נקייה בצבע הזה (מומלץ) – רקע בהיר, המוצר בלבד',
  slot2: '2 · תמונה בחדר (מומלץ) – מוצגת במעבר עכבר',
  extras: '3+ · תמונות נוספות',
} as const;

/**
 * Product photos (Phase 2d, ADM-04; numbered slots, decision 117): per color group, slot 1 is the clean product photo
 * (required to show the product), slot 2 the room photo (mouse-over on the card), "3+" the rest. The slot sets the
 * photo kind; moving a photo into a slot changes its kind after a confirm, and the product's last clean photo cannot
 * become a room photo. Upload by drag-and-drop, picker or camera (files fill slots 1, 2, then "3+"), or into one slot.
 * Every change is saved at once — photos are not part of the product's "save" button.
 */
@Component({
  selector: 'hga-product-images',
  imports: [
    NgTemplateOutlet,
    CdkDropList,
    CdkDrag,
    CdkDragHandle,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    LucideCamera,
    LucideChevronLeft,
    LucideChevronRight,
    LucideGripVertical,
    LucideImagePlus,
    LucideTrash2,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './product-images.html',
  styleUrl: './product-images.scss',
})
export class ProductImages {
  readonly productId = input.required<number>();
  readonly productActive = input(false);
  readonly colors = input<ColorOption[]>([]);
  readonly canEdit = input(false);
  /** The photos, kept in sync with the server; the parent reads the count. */
  readonly images = model<AdminImage[]>([]);

  private readonly api = inject(CatalogApi);
  private readonly snack = inject(MatSnackBar);

  protected readonly labels = SLOT_LABELS_HE;
  protected readonly accept = IMAGE_UPLOAD.types.join(',');
  protected readonly uploads = signal<Upload[]>([]);
  protected readonly dragOver = signal(false);
  protected readonly busy = signal(false);
  /** Color given to files dropped or picked in the drop zone. */
  protected readonly uploadColor = signal<string | null>(null);
  /** Set by a slot's own upload button, until its files are picked. */
  private pendingTarget: UploadTarget | null = null;

  protected readonly sortedColors = computed(() => [
    ...this.colors().filter((c) => c.used),
    ...this.colors().filter((c) => !c.used),
  ]);
  private readonly colorOrder = computed(() => this.sortedColors().map((c) => c.code));
  protected readonly groups = computed(() => photoGroups(this.images(), this.colorOrder()));
  /** No clean product photo at all: the product cannot be shown (decision 116). */
  protected readonly noCleanPhoto = computed(() => !this.images().some((i) => i.kind === 'cutout'));
  /** Colors of the product that have no photo of their own yet. */
  protected readonly colorsWithoutPhotos = computed(() =>
    this.colors().filter((c) => c.used && !this.images().some((i) => i.colorCode === c.code)),
  );

  protected colorLabel(code: string | null): string {
    return code === null ? 'כל הצבעים' : (this.colors().find((c) => c.code === code)?.labelHe ?? code);
  }

  protected groupId(g: PhotoGroup): string {
    return `photos-${g.colorCode ?? 'all'}`;
  }

  // ---------- Upload ----------

  protected onDragOver(event: DragEvent) {
    if (!this.canEdit() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dragOver.set(true);
  }

  protected onDrop(event: DragEvent) {
    if (!this.canEdit()) return;
    event.preventDefault();
    this.dragOver.set(false);
    this.uploadFiles([...(event.dataTransfer?.files ?? [])], null);
  }

  /** A slot's own button: the next picked files go into that slot. */
  protected pickFor(input: HTMLInputElement, colorCode: string | null, slot: SlotTarget | 'extra') {
    this.pendingTarget = { colorCode, slot };
    input.click();
  }

  /** The drop zone's own inputs (`files`, `camera`) never carry a slot; a slot button's input does. */
  protected onPick(input: HTMLInputElement, fromSlot = false) {
    const target = fromSlot ? this.pendingTarget : null;
    this.pendingTarget = null;
    this.uploadFiles([...(input.files ?? [])], target);
    input.value = '';
  }

  /** One at a time, so a phone on a slow line is not flooded and the order stays as picked. */
  private async uploadFiles(files: File[], target: UploadTarget | null) {
    const queue = files.map((file) => ({
      file,
      upload: { key: nextUpload++, name: file.name, percent: 0, error: '' },
    }));
    this.uploads.update((list) => [...list, ...queue.map((q) => q.upload)]);
    for (const [index, { file, upload }] of queue.entries()) {
      const problem = !IMAGE_UPLOAD.types.includes(file.type as (typeof IMAGE_UPLOAD.types)[number])
        ? IMAGE_PROBLEMS.type
        : file.size > IMAGE_UPLOAD.maxBytes
          ? IMAGE_PROBLEMS.too_large
          : '';
      if (problem) {
        this.setUpload(upload.key, { error: problem });
        continue;
      }
      const colorCode = target ? target.colorCode : this.uploadColor();
      const group = this.groups().find((g) => g.colorCode === colorCode) ?? photoGroups([], [])[0]!;
      // A slot button fills that slot with the first file; the rest go to "3+". The drop zone fills 1, 2, then "3+".
      const slot: SlotTarget | 'extra' = target ? (index === 0 ? target.slot : 'extra') : 'extra';
      const kind: ImageKindCode = target ? SLOT_KIND[slot] : nextUploadKind(group);
      try {
        const image = await this.send(file, upload.key, colorCode, kind);
        let next = [...this.images(), image];
        if (slot !== 'extra') next = applyMove(next, image.id, slot);
        this.images.set(next);
        this.uploads.update((list) => list.filter((u) => u.key !== upload.key));
        await this.saveOrder(next);
      } catch (e) {
        this.setUpload(upload.key, { error: errorMessage(e) });
      }
    }
  }

  private send(file: File, key: number, colorCode: string | null, kind: ImageKindCode): Promise<AdminImage> {
    return new Promise((resolve, reject) => {
      this.api.uploadImage(this.productId(), file, { colorCode, kind }).subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress && event.total)
            this.setUpload(key, { percent: Math.round((100 * event.loaded) / event.total) });
          if (event.type === HttpEventType.Response) resolve(event.body!);
        },
        error: reject,
      });
    });
  }

  private setUpload(key: number, change: Partial<Upload>) {
    this.uploads.update((list) => list.map((u) => (u.key === key ? { ...u, ...change } : u)));
  }

  protected dismiss(key: number) {
    this.uploads.update((list) => list.filter((u) => u.key !== key));
  }

  // ---------- Slots and order ----------

  /** Stores the slot order ([slot 1, slot 2, ...rest] per group) when it differs from the server's. */
  private async saveOrder(images: AdminImage[]) {
    const order = storedOrder(images, this.colorOrder());
    if (order.every((id, i) => images[i]?.id === id)) return;
    this.images.set(await this.api.reorderImages(this.productId(), order));
  }

  /** Moves a photo into slot 1 or 2 of its group; the slot sets its kind (decision 117). */
  protected toSlot(image: AdminImage, target: SlotTarget) {
    const plan = planMove(this.images(), image, target);
    if (plan.kind === 'refused') {
      this.snack.open('זו תמונת המוצר הנקייה היחידה. העלו תמונה נקייה אחרת קודם.', 'הבנתי', { duration: 8000 });
      return;
    }
    if (
      plan.kind === 'confirm-kind' &&
      !confirm(plan.to === 'cutout' ? 'התמונה תסומן כתמונת מוצר נקייה. להמשיך?' : 'התמונה תסומן כתמונה בחדר. להמשיך?')
    )
      return;
    const before = this.images();
    this.run(
      async () => {
        if (plan.kind === 'confirm-kind') {
          const saved = await this.api.updateImage(this.productId(), image.id, {
            colorCode: image.colorCode,
            altHe: image.altHe,
            kind: plan.to,
          });
          this.images.update((list) => list.map((i) => (i.id === saved.id ? saved : i)));
        }
        const next = applyMove(this.images(), image.id, target);
        this.images.set(next);
        await this.saveOrder(next);
      },
      () => this.images.set(before),
    );
  }

  protected dropExtra(group: PhotoGroup, event: CdkDragDrop<AdminImage[]>) {
    if (event.previousIndex !== event.currentIndex) this.moveExtra(group, event.previousIndex, event.currentIndex);
  }

  /** Arrow buttons inside "3+": in RTL, "earlier" is to the right. */
  protected moveExtra(group: PhotoGroup, from: number, to: number) {
    const before = this.images();
    const next = moveExtra(before, group, from, to);
    if (next === before) return;
    this.images.set(next);
    this.run(
      () => this.saveOrder(next),
      () => this.images.set(before),
    );
  }

  // ---------- Edit and delete ----------

  protected update(image: AdminImage, change: Partial<AdminImageInput>) {
    const input: AdminImageInput = { colorCode: image.colorCode, kind: image.kind, altHe: image.altHe, ...change };
    if (!input.altHe.trim()) {
      this.snack.open('צריך תיאור לתמונה (לקוראי מסך).', undefined, { duration: 4000 });
      this.images.update((list) => [...list]);
      return;
    }
    this.run(async () => {
      const saved = await this.api.updateImage(this.productId(), image.id, input);
      const next = this.images().map((i) => (i.id === saved.id ? saved : i));
      this.images.set(next);
      // A color change moves the photo to another group: keep the slot order.
      await this.saveOrder(next);
    });
  }

  protected remove(image: AdminImage) {
    if (this.productActive() && this.images().length === 1) {
      this.snack.open('זו התמונה האחרונה של מוצר שמוצג באתר. הסתירו את המוצר קודם, או העלו תמונה אחרת.', 'הבנתי', {
        duration: 8000,
      });
      return;
    }
    if (
      this.productActive() &&
      image.kind === 'cutout' &&
      this.images().filter((i) => i.kind === 'cutout').length === 1
    ) {
      this.snack.open(
        'למוצר שמוצג באתר צריך תמונת מוצר נקייה. העלו תמונה נקייה אחרת קודם, או הסתירו את המוצר.',
        'הבנתי',
        {
          duration: 8000,
        },
      );
      return;
    }
    if (!confirm('למחוק את התמונה? אי אפשר לבטל.')) return;
    this.run(async () => {
      await this.api.deleteImage(this.productId(), image.id);
      const next = this.images().filter((i) => i.id !== image.id);
      this.images.set(next);
      this.snack.open('התמונה נמחקה.', undefined, { duration: 3000 });
      await this.saveOrder(next);
    });
  }

  private async run(action: () => Promise<void>, undo?: () => void) {
    this.busy.set(true);
    try {
      await action();
    } catch (e) {
      undo?.();
      this.snack.open(errorMessage(e), 'סגירה', { duration: 8000 });
    } finally {
      this.busy.set(false);
    }
  }
}
