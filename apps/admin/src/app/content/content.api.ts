import { Injectable, inject } from '@angular/core';
import { HttpClient, type HttpEvent } from '@angular/common/http';
import { firstValueFrom, type Observable } from 'rxjs';
import type {
  AdminAnnouncement,
  AdminAnnouncementInput,
  AdminBanner,
  AdminBannerInput,
  AdminContentImage,
  AdminContentVideo,
  AdminFaqGroup,
  AdminFaqGroupInput,
  AdminHome,
  AdminHomeInput,
  AdminInfoPage,
  AdminInfoPageInput,
  AdminLandingPage,
  AdminLandingPageInput,
  AdminLandingPreview,
  AdminPromotionSource,
  AdminSiteContent,
  AdminSiteContentInput,
} from '@hg/models';

const BASE = '/api/admin/content';

/** "תוכן" (Phase 8a, ADM-06, permission content.manage). Every update sends `expectedUpdatedAt` in the input. */
@Injectable({ providedIn: 'root' })
export class ContentApi {
  private readonly http = inject(HttpClient);

  site() {
    return firstValueFrom(this.http.get<AdminSiteContent>(`${BASE}/site`));
  }
  saveSite(input: AdminSiteContentInput) {
    return firstValueFrom(this.http.put<AdminSiteContent>(`${BASE}/site`, input));
  }

  announcements() {
    return firstValueFrom(this.http.get<AdminAnnouncement[]>(`${BASE}/announcements`));
  }
  announcement(id: number) {
    return firstValueFrom(this.http.get<AdminAnnouncement>(`${BASE}/announcements/${id}`));
  }
  createAnnouncement(input: AdminAnnouncementInput) {
    return firstValueFrom(this.http.post<AdminAnnouncement>(`${BASE}/announcements`, input));
  }
  updateAnnouncement(id: number, input: AdminAnnouncementInput) {
    return firstValueFrom(this.http.put<AdminAnnouncement>(`${BASE}/announcements/${id}`, input));
  }
  deleteAnnouncement(id: number) {
    return firstValueFrom(this.http.delete<void>(`${BASE}/announcements/${id}`));
  }

  pages() {
    return firstValueFrom(this.http.get<AdminInfoPage[]>(`${BASE}/pages`));
  }
  page(id: number) {
    return firstValueFrom(this.http.get<AdminInfoPage>(`${BASE}/pages/${id}`));
  }
  createPage(input: AdminInfoPageInput) {
    return firstValueFrom(this.http.post<AdminInfoPage>(`${BASE}/pages`, input));
  }
  updatePage(id: number, input: AdminInfoPageInput) {
    return firstValueFrom(this.http.put<AdminInfoPage>(`${BASE}/pages/${id}`, input));
  }
  deletePage(id: number) {
    return firstValueFrom(this.http.delete<void>(`${BASE}/pages/${id}`));
  }

  faqGroups() {
    return firstValueFrom(this.http.get<AdminFaqGroup[]>(`${BASE}/faq`));
  }
  faqGroup(id: number) {
    return firstValueFrom(this.http.get<AdminFaqGroup>(`${BASE}/faq/${id}`));
  }
  createFaqGroup(input: AdminFaqGroupInput) {
    return firstValueFrom(this.http.post<AdminFaqGroup>(`${BASE}/faq`, input));
  }
  updateFaqGroup(id: number, input: AdminFaqGroupInput) {
    return firstValueFrom(this.http.put<AdminFaqGroup>(`${BASE}/faq/${id}`, input));
  }
  deleteFaqGroup(id: number) {
    return firstValueFrom(this.http.delete<void>(`${BASE}/faq/${id}`));
  }

  banners() {
    return firstValueFrom(this.http.get<AdminBanner[]>(`${BASE}/banners`));
  }
  banner(id: number) {
    return firstValueFrom(this.http.get<AdminBanner>(`${BASE}/banners/${id}`));
  }
  createBanner(input: AdminBannerInput) {
    return firstValueFrom(this.http.post<AdminBanner>(`${BASE}/banners`, input));
  }
  updateBanner(id: number, input: AdminBannerInput) {
    return firstValueFrom(this.http.put<AdminBanner>(`${BASE}/banners/${id}`, input));
  }
  deleteBanner(id: number) {
    return firstValueFrom(this.http.delete<void>(`${BASE}/banners/${id}`));
  }

  /** Upload progress events, then the stored content photo (multipart field `file`). */
  /** `url`: another upload route of the same pipeline (a category / room header photo, D4). */
  uploadImage(file: File, url = `${BASE}/images`): Observable<HttpEvent<AdminContentImage>> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<AdminContentImage>(url, body, { reportProgress: true, observe: 'events' });
  }

  /** Upload progress events, then the stored banner video (multipart field `file`). */
  uploadVideo(file: File): Observable<HttpEvent<AdminContentVideo>> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<AdminContentVideo>(`${BASE}/videos`, body, { reportProgress: true, observe: 'events' });
  }

  home() {
    return firstValueFrom(this.http.get<AdminHome>(`${BASE}/home`));
  }
  /** The promotions a product row may use (content.manage; the promotions list itself needs promotions.manage). */
  promotionSources() {
    return firstValueFrom(this.http.get<AdminPromotionSource[]>(`${BASE}/promotion-sources`));
  }
  saveHome(input: AdminHomeInput) {
    return firstValueFrom(this.http.put<AdminHome>(`${BASE}/home`, input));
  }

  landingPages() {
    return firstValueFrom(this.http.get<AdminLandingPage[]>(`${BASE}/landing`));
  }
  landingPage(id: number) {
    return firstValueFrom(this.http.get<AdminLandingPage>(`${BASE}/landing/${id}`));
  }
  createLandingPage(input: AdminLandingPageInput) {
    return firstValueFrom(this.http.post<AdminLandingPage>(`${BASE}/landing`, input));
  }
  updateLandingPage(id: number, input: AdminLandingPageInput) {
    return firstValueFrom(this.http.put<AdminLandingPage>(`${BASE}/landing/${id}`, input));
  }
  deleteLandingPage(id: number) {
    return firstValueFrom(this.http.delete<void>(`${BASE}/landing/${id}`));
  }
  /** A signed storefront address that shows the saved page whatever its status or dates, valid 30 minutes. */
  landingPreview(id: number) {
    return firstValueFrom(this.http.post<AdminLandingPreview>(`${BASE}/landing/${id}/preview`, {}));
  }
}
