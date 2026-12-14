import { ChangeDetectionStrategy, Component, Injector, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { focusFirstInvalid } from './focus-invalid';

@Component({
  selector: 'hg-test-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form novalidate (submit)="submit($event)">
      <input id="a" [attr.aria-invalid]="bad().includes('a') ? true : null" />
      <input id="b" [attr.aria-invalid]="bad().includes('b') ? true : null" />
      <button type="submit">send</button>
    </form>
  `,
})
class TestForm {
  private readonly injector = inject(Injector);
  readonly bad = signal<string[]>([]);
  readonly next = signal<string[]>([]);
  submit(event: Event) {
    event.preventDefault();
    this.bad.set(this.next());
    focusFirstInvalid(event.target, this.injector);
  }
}

describe('focusFirstInvalid', () => {
  async function submitWith(bad: string[]) {
    const f = TestBed.createComponent(TestForm);
    f.componentInstance.next.set(bad);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('button')!.focus();
    el.querySelector<HTMLButtonElement>('button')!.click();
    await f.whenStable();
    return el;
  }

  it('focuses the first invalid field in page order once it is rendered', async () => {
    const el = await submitWith(['b', 'a']);
    expect(document.activeElement).toBe(el.querySelector('#a'));
  });

  it('leaves the focus alone when nothing is invalid', async () => {
    const el = await submitWith([]);
    expect(document.activeElement).toBe(el.querySelector('button'));
  });
});
