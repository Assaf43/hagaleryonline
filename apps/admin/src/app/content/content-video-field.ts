import { ChangeDetectionStrategy, Component, inject, model, signal } from '@angular/core';
import { HttpEventType } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { LucideFilm } from '@lucide/angular';
import { CONTENT_VIDEO, type AdminContentVideo } from '@hg/models';
import { CONTENT_VIDEO_PROBLEMS, errorMessage } from '../core/errors';
import { ContentApi } from './content.api';

/**
 * A banner video (D3 follow-up): drag or pick one MP4; it is uploaded at once and the field holds the stored video,
 * shown muted as a preview. Optional, so it can be removed. The banner's desktop photo stays its poster and is what
 * visitors who asked for less motion see.
 */
@Component({
  selector: 'hga-content-video-field',
  imports: [MatButtonModule, MatProgressBarModule, LucideFilm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './content-image-field.scss',
  template: `
    <div class="field" [class.over]="dragOver()" [class.invalid]="!!error()">
      <span class="label" [id]="id + '-label'">סרטון (לא חובה)</span>
      @if (value(); as current) {
        <video class="preview" [src]="current.video.url" muted loop playsinline controls preload="metadata"></video>
      }
      <div
        class="drop"
        role="group"
        [attr.aria-labelledby]="id + '-label'"
        (dragover)="onDragOver($event)"
        (dragleave)="dragOver.set(false)"
        (drop)="onDrop($event)"
      >
        @if (!value()) {
          <svg lucideFilm aria-hidden="true"></svg>
          <p class="drag-note">גררו סרטון לכאן, או:</p>
        }
        <div class="pick">
          <button matButton="tonal" type="button" [disabled]="busy()" (click)="files.click()">
            {{ value() ? 'החלפת סרטון' : 'בחירת סרטון' }}
          </button>
          @if (value()) {
            <button matButton type="button" class="clear" [disabled]="busy()" (click)="clear()">הסרה</button>
          }
        </div>
        <input #files type="file" [accept]="accept" hidden (change)="onPick(files)" />
        <p class="hint">
          MP4 לרוחב ביחס 16:9 בלבד, 1920×1080 (לפחות 1280×720), עד 15MB, 10–20 שניות, בלי קול. אותו סרטון מוצג במלואו
          בכל המסכים, ולכן סרטון לגובה או ביחס אחר לא נכנס. עד שהסרטון נטען, ולמי שביקש פחות תנועה, מוצגת התמונה
          לדסקטופ: גם היא ביחס 16:9, רצוי תמונה מתוך הסרטון. בבאנר עם סרטון אין תמונה לנייד.
        </p>
      </div>
      @if (busy()) {
        <mat-progress-bar
          [mode]="percent() < 100 ? 'determinate' : 'indeterminate'"
          [value]="percent()"
          aria-label="מעלה סרטון"
        ></mat-progress-bar>
      }
      @if (error()) {
        <p class="error" role="alert">{{ error() }}</p>
      }
    </div>
  `,
})
export class ContentVideoField {
  /** The stored video (id and URL), or null. */
  readonly value = model<AdminContentVideo | null>(null);

  private readonly api = inject(ContentApi);
  private static nextId = 1;
  protected readonly id = `hga-content-video-${ContentVideoField.nextId++}`;

  protected readonly accept = CONTENT_VIDEO.types.join(',');
  protected readonly dragOver = signal(false);
  protected readonly busy = signal(false);
  protected readonly percent = signal(0);
  protected readonly error = signal('');

  protected onDragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dragOver.set(true);
  }

  protected onDrop(event: DragEvent) {
    event.preventDefault();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void this.upload(file);
  }

  protected onPick(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.upload(file);
  }

  protected clear() {
    this.error.set('');
    this.value.set(null);
  }

  async upload(file: File) {
    if (this.busy()) return;
    this.error.set('');
    if (!CONTENT_VIDEO.types.includes(file.type as (typeof CONTENT_VIDEO.types)[number])) {
      this.error.set(CONTENT_VIDEO_PROBLEMS.type!);
      return;
    }
    if (file.size > CONTENT_VIDEO.maxBytes) {
      this.error.set(CONTENT_VIDEO_PROBLEMS.too_large!);
      return;
    }
    this.busy.set(true);
    this.percent.set(0);
    try {
      const stored = await new Promise<AdminContentVideo>((resolve, reject) => {
        this.api.uploadVideo(file).subscribe({
          next: (event) => {
            if (event.type === HttpEventType.UploadProgress && event.total)
              this.percent.set(Math.round((100 * event.loaded) / event.total));
            if (event.type === HttpEventType.Response) resolve(event.body!);
          },
          error: reject,
        });
      });
      this.value.set(stored);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
