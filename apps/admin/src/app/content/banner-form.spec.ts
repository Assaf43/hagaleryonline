import type { AdminBanner } from '@hg/models';
import { bannerInput, emptyBannerForm, toBannerForm, type BannerForm } from './banner-form';

const IMAGE = { id: 7, image: { url: '/media/content/a.webp', altHe: '' } };

const valid = (): BannerForm => ({
  ...emptyBannerForm(),
  nameHe: 'מבצע חורף',
  headlineHe: 'מבצע החורף',
  linkUrl: '/category/sofas',
  image: IMAGE,
  altHe: 'ספה בסלון',
});

describe('banner form', () => {
  it('builds the input with optional fields as null', () => {
    const { input, errors } = bannerInput(valid());
    expect(errors).toEqual({});
    expect(input).toEqual({
      nameHe: 'מבצע חורף',
      headlineHe: 'מבצע החורף',
      sublineHe: null,
      ctaLabelHe: null,
      linkUrl: '/category/sofas',
      imageId: 7,
      mobileImageId: null,
      videoId: null,
      altHe: 'ספה בסלון',
      overlay: 'none',
      active: true,
      startsAt: null,
      endsAt: null,
    });
  });

  it('sends the phone photo and the video when there are', () => {
    const f = {
      ...valid(),
      mobileImage: { id: 9, image: IMAGE.image },
      video: { id: 4, video: { id: 4, url: '/media/content/videos/v.mp4' } },
    };
    expect(bannerInput(f).input).toMatchObject({ mobileImageId: 9, videoId: 4 });
  });

  it('requires name, headline, link, desktop photo and alt text', () => {
    const { input, errors } = bannerInput(emptyBannerForm());
    expect(input).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(['altHe', 'headlineHe', 'image', 'linkUrl', 'nameHe']);
  });

  it('refuses too long optional texts and an end before the start', () => {
    const f = {
      ...valid(),
      sublineHe: 'א'.repeat(161),
      startDate: '2026-12-10',
      endDate: '2026-12-01',
    };
    const { input, errors } = bannerInput(f);
    expect(input).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(['endDate', 'sublineHe']);
  });

  it('sends whole Israel days', () => {
    const f = { ...valid(), startDate: '2026-12-01', endDate: '2026-12-31' };
    const { input } = bannerInput(f);
    expect(input?.startsAt).toBeTruthy();
    expect(Date.parse(input!.endsAt!)).toBeGreaterThan(Date.parse(input!.startsAt!));
  });

  it('fills the form from a saved banner', () => {
    const b: AdminBanner = {
      id: 3,
      nameHe: 'ש',
      headlineHe: 'כ',
      sublineHe: null,
      ctaLabelHe: 'לחנות',
      linkUrl: '/x',
      imageId: 7,
      image: IMAGE.image,
      mobileImageId: null,
      mobileImage: null,
      videoId: 5,
      video: { id: 5, url: '/media/content/videos/v.mp4' },
      altHe: 'א',
      overlay: 'light',
      active: false,
      startsAt: null,
      endsAt: null,
      createdAt: '2026-11-17T10:00:00.000Z',
      updatedAt: '2026-11-17T10:00:00.000Z',
    };
    const f = toBannerForm(b);
    expect(f.image?.id).toBe(7);
    expect(f.mobileImage).toBeNull();
    expect(f.sublineHe).toBe('');
    expect(f.active).toBe(false);
    expect(f.overlay).toBe('light');
    expect(f.video?.id).toBe(5);
    // No buttons on banners: a stored button label is cleared on the next save.
    expect(bannerInput({ ...f, altHe: 'א' }).input).toMatchObject({ overlay: 'light', ctaLabelHe: null, videoId: 5 });
  });
});
