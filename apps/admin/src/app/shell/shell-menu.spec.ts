import { BreakpointObserver } from '@angular/cdk/layout';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { Shell } from './shell';

describe('Shell menu: תקלות ומצב המערכת', () => {
  const mount = (permissions: string[]) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            me: signal({ permissions, isSuperAdmin: false, idleTimeoutMs: null }),
            isSuperAdmin: signal(false),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).match(() => true);
    return fixture.nativeElement as HTMLElement;
  };
  const link = (el: HTMLElement) => el.querySelector('a[href="/system"]');

  it('shows the item with system.view', () => {
    expect(link(mount(['system.view']))?.textContent).toContain('תקלות ומצב המערכת');
  });

  it('hides the item without system.view', () => {
    expect(link(mount(['orders.manage']))).toBeNull();
  });
});

// Audit A-05: the phone "תפריט" button did not say whether the side menu is open.
describe('Shell phone menu button', () => {
  it('exposes the side menu state with aria-expanded', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: BreakpointObserver, useValue: { observe: () => of({ matches: true, breakpoints: {} }) } },
        {
          provide: AuthService,
          useValue: {
            me: signal({ permissions: [], isSuperAdmin: false, idleTimeoutMs: null }),
            isSuperAdmin: signal(false),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).match(() => true);
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-label="תפריט"]',
    )!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });
});

// Audit A-01: no <main> landmark and no skip link in the admin.
describe('Shell landmarks', () => {
  it('has a <main id="main"> around the screens and a skip link that moves the focus there', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            me: signal({ permissions: [], isSuperAdmin: false, idleTimeoutMs: null }),
            isSuperAdmin: signal(false),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Shell);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).match(() => true);
    const el = fixture.nativeElement as HTMLElement;
    const main = el.querySelector<HTMLElement>('main#main')!;
    expect(main).toBeTruthy();
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(main.querySelector('router-outlet')).toBeTruthy();
    const skip = el.querySelector<HTMLAnchorElement>('a.skip-link')!;
    expect(el.querySelector('a, button')).toBe(skip);
    expect(skip.textContent?.trim()).toBe('דילוג לתוכן');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    skip.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(main);
    fixture.nativeElement.remove();
  });
});
