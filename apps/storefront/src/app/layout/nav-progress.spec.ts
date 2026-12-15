import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { NAV_PROGRESS_DELAY_MS, NavProgress } from './nav-progress';

@Component({ template: '' })
class Page {}

describe('NavProgress', () => {
  afterEach(() => vi.useRealTimers());

  function setup(resolveAfter: Promise<boolean>) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', component: Page },
          { path: 'slow', component: Page, resolve: { ready: () => resolveAfter } },
        ]),
      ],
    });
    const f = TestBed.createComponent(NavProgress);
    f.detectChanges();
    const bar = () => (f.nativeElement as HTMLElement).querySelector('.nav-bar')!;
    return { f, bar };
  }

  it('shows the bar only after 300 ms of waiting, and hides it when the page arrives', async () => {
    vi.useFakeTimers();
    let done!: (v: boolean) => void;
    const { f, bar } = setup(new Promise<boolean>((r) => (done = r)));
    expect(bar().getAttribute('aria-hidden')).toBe('true');
    const nav = TestBed.inject(Router).navigateByUrl('/slow');
    await vi.advanceTimersByTimeAsync(NAV_PROGRESS_DELAY_MS - 50);
    f.detectChanges();
    expect(bar().classList.contains('on')).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    f.detectChanges();
    expect(bar().classList.contains('on')).toBe(true);
    done(true);
    await nav;
    f.detectChanges();
    expect(bar().classList.contains('on')).toBe(false);
  });

  it('never shows for a quick navigation', async () => {
    vi.useFakeTimers();
    const { f, bar } = setup(Promise.resolve(true));
    await TestBed.inject(Router).navigateByUrl('/slow');
    await vi.advanceTimersByTimeAsync(NAV_PROGRESS_DELAY_MS * 2);
    f.detectChanges();
    expect(bar().classList.contains('on')).toBe(false);
  });
});
