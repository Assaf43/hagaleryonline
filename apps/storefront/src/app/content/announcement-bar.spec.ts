import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import type { AnnouncementView } from '@hg/models';
import { ANNOUNCEMENT_INTERVAL_MS, AnnouncementBar } from './announcement-bar';
import { SiteContentStore } from './site-content.store';

const ann = (id: number, textHe: string, linkUrl: string | null = null): AnnouncementView => ({
  id,
  version: 1,
  textHe,
  linkUrl,
  linkLabelHe: linkUrl ? 'לפרטים' : null,
});

function render(announcements: AnnouncementView[]) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  TestBed.inject(SiteContentStore).site.set({
    supportPhone: '',
    supportEmail: '',
    whatsapp: '',
    shippingHtml: '',
    accessibilityCoordinator: null,
    footerPages: [],
    announcement: announcements[0] ?? null,
    announcements,
  });
  const fixture = TestBed.createComponent(AnnouncementBar);
  fixture.detectChanges();
  return fixture;
}

describe('AnnouncementBar', () => {
  afterEach(() => vi.useRealTimers());

  it('shows one message with its link, no close button and no controls', () => {
    const fixture = render([ann(1, 'משלוח חינם', '/info/shipping')]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('משלוח חינם');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/info/shipping');
    expect(el.querySelectorAll('button')).toHaveLength(0);
  });

  it('renders nothing without a live announcement', () => {
    const fixture = render([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('.bar')).toBeNull();
  });

  it('rotates several messages, holds while hovered, and the arrows and pause button stop it (decision 119)', async () => {
    vi.useFakeTimers();
    const fixture = render([ann(1, 'ראשונה'), ann(2, 'שנייה'), ann(3, 'שלישית')]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const text = () => el.querySelector('p')?.textContent?.trim();
    expect(text()).toBe('ראשונה');
    const labels = [...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['ההודעה הקודמת', 'ההודעה הבאה', 'עצירת החלפת ההודעות']);

    vi.advanceTimersByTime(ANNOUNCEMENT_INTERVAL_MS);
    fixture.detectChanges();
    expect(text()).toBe('שנייה');

    const bar = el.querySelector('.bar')!;
    bar.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(ANNOUNCEMENT_INTERVAL_MS * 2);
    fixture.detectChanges();
    expect(text()).toBe('שנייה');
    bar.dispatchEvent(new Event('pointerleave'));

    el.querySelector<HTMLButtonElement>('button[aria-label="ההודעה הקודמת"]')!.click();
    fixture.detectChanges();
    expect(text()).toBe('ראשונה');
    expect(el.querySelector('.pause')?.getAttribute('aria-label')).toBe('הפעלת החלפת ההודעות');
    expect(el.querySelector('p')?.getAttribute('aria-live')).toBe('polite');
    vi.advanceTimersByTime(ANNOUNCEMENT_INTERVAL_MS * 2);
    fixture.detectChanges();
    expect(text()).toBe('ראשונה');

    el.querySelector<HTMLButtonElement>('button[aria-label="ההודעה הקודמת"]')!.click();
    fixture.detectChanges();
    expect(text()).toBe('שלישית');
  });
});
