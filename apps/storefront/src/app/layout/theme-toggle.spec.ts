import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThemeToggle } from '@hg/ui';

// Audit A-02: the light / dark button had a fixed name and no state, so the current theme was not exposed.
describe('ThemeToggle (shared UI, tested here)', () => {
  afterEach(() => TestBed.inject(DOCUMENT).documentElement.removeAttribute('data-theme'));

  it('is a toggle button: pressed while dark, and follows a change', () => {
    const fixture = TestBed.createComponent(ThemeToggle);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('מצב כהה');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    button.click();
    fixture.detectChanges();
    expect(TestBed.inject(DOCUMENT).documentElement.getAttribute('data-theme')).toBe('dark');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    button.click();
    fixture.detectChanges();
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('starts pressed when the page is already dark (the server wrote the saved choice)', () => {
    TestBed.inject(DOCUMENT).documentElement.setAttribute('data-theme', 'dark');
    const fixture = TestBed.createComponent(ThemeToggle);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
  });
});
