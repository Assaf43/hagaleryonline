import { Injectable, computed, inject, signal } from '@angular/core';
import type { AnnouncementView, SiteContentView } from '@hg/models';
import { ContentApi } from './content.api';

/**
 * Site details, the live announcements and the footer pages (NAV-04, SRV-04), loaded once for the whole app. The bar
 * cannot be closed since D3 (decision 119), so there is no cookie to read any more.
 */
@Injectable({ providedIn: 'root' })
export class SiteContentStore {
  private readonly api = inject(ContentApi);
  private loading: Promise<void> | null = null;

  readonly site = signal<SiteContentView | null>(null);
  /** Every live announcement, in the bar's order. */
  readonly announcements = computed<AnnouncementView[]>(() => this.site()?.announcements ?? []);
  readonly footerPages = computed(() => this.site()?.footerPages ?? []);
  readonly contact = computed(() => {
    const s = this.site();
    return { phone: s?.supportPhone ?? '', email: s?.supportEmail ?? '', whatsapp: s?.whatsapp ?? '' };
  });
  readonly shippingHtml = computed(() => this.site()?.shippingHtml ?? '');

  /** Loads once per app (the server render passes the result to the browser). */
  load(): Promise<void> {
    this.loading ??= this.api
      .site()
      .then((site) => this.site.set(site))
      .catch(() => {
        // The site works without the bar and the footer pages; try again on the next navigation.
        this.loading = null;
      });
    return this.loading;
  }
}
