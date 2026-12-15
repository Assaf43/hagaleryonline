import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialog } from './confirm-dialog';

// Admin pass (9d-2): the dialog had no title, so a screen reader announced "dialog" and "ביטול" without the question.
describe('ConfirmDialog', () => {
  it('is named by its question and starts on "ביטול"', async () => {
    TestBed.configureTestingModule({});
    const ref = TestBed.inject(MatDialog).open(ConfirmDialog, { data: { message: 'להעביר את ההזמנה?' } });
    TestBed.tick();
    await firstValueFrom(ref.afterOpened());
    TestBed.tick();
    const container = document.querySelector('mat-dialog-container')!;
    const labelId = container.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId!)?.textContent?.trim()).toBe('להעביר את ההזמנה?');
    // jsdom has no layout, so Material's focus trap cannot focus here; the browser pass saw the focus on "ביטול"
    expect(container.querySelector('[cdkFocusInitial]')?.textContent?.trim()).toBe('ביטול');
    // the visible copy stays as it was, and stays readable in a screen reader's browse mode (review 9d-2)
    expect(container.querySelector('p.confirm-message')?.hasAttribute('aria-hidden')).toBe(false);
    ref.close();
  });
});
