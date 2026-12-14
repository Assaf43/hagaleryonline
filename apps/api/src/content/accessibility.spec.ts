import { HttpException } from '@nestjs/common';
import { ContentAdminService } from './content-admin.service.js';
import { parseSiteContentInput } from './content-admin-input.js';
import { accessibilityCoordinator } from './accessibility.js';

const base = {
  supportPhone: '03-1234567',
  supportEmail: 'help@example.test',
  whatsapp: '972501234567',
  shippingHtml: '<p>משלוח.</p>',
};

describe('site input: accessibility coordinator (9d-1)', () => {
  it('accepts the three fields, trimmed', () => {
    const out = parseSiteContentInput({
      ...base,
      a11yCoordinatorName: '  דנה כהן ',
      a11yCoordinatorPhone: '03-7654321',
      a11yCoordinatorEmail: 'access@example.test',
    });
    expect(out).toMatchObject({
      a11yCoordinatorName: 'דנה כהן',
      a11yCoordinatorPhone: '03-7654321',
      a11yCoordinatorEmail: 'access@example.test',
    });
  });

  it('turns missing, null and blank into null', () => {
    expect(parseSiteContentInput(base)).toMatchObject({
      a11yCoordinatorName: null,
      a11yCoordinatorPhone: null,
      a11yCoordinatorEmail: null,
    });
    expect(
      parseSiteContentInput({
        ...base,
        a11yCoordinatorName: '',
        a11yCoordinatorPhone: '  ',
        a11yCoordinatorEmail: null,
      }),
    ).toMatchObject({ a11yCoordinatorName: null, a11yCoordinatorPhone: null, a11yCoordinatorEmail: null });
  });

  it.each([
    ['a11yCoordinatorName', 'א'.repeat(101)],
    ['a11yCoordinatorPhone', 'call us'],
    ['a11yCoordinatorEmail', 'not-an-email'],
  ])('refuses a bad %s', (field, value) => {
    try {
      parseSiteContentInput({ ...base, [field]: value });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getResponse()).toMatchObject({ code: 'invalid', field });
    }
  });

  it('allows a name of exactly 100 characters', () => {
    expect(parseSiteContentInput({ ...base, a11yCoordinatorName: 'א'.repeat(100) }).a11yCoordinatorName).toHaveLength(
      100,
    );
  });
});

describe('accessibilityCoordinator view', () => {
  it('is null while the name is empty, even with a phone', () => {
    expect(
      accessibilityCoordinator({ a11yCoordinatorName: null, a11yCoordinatorPhone: '03-1', a11yCoordinatorEmail: null }),
    ).toBeNull();
    expect(
      accessibilityCoordinator({ a11yCoordinatorName: '  ', a11yCoordinatorPhone: null, a11yCoordinatorEmail: null }),
    ).toBeNull();
  });

  it('is the object once there is a name', () => {
    expect(
      accessibilityCoordinator({
        a11yCoordinatorName: 'דנה',
        a11yCoordinatorPhone: null,
        a11yCoordinatorEmail: 'a@b.co',
      }),
    ).toEqual({ name: 'דנה', phone: null, email: 'a@b.co' });
  });
});

describe('the accessibility page is a system page', () => {
  const page = {
    id: 7,
    slug: 'accessibility',
    systemKey: 'accessibility',
    titleHe: 'הצהרת נגישות',
    bodyHtml: '<p>x</p>',
    metaDescriptionHe: null,
    published: true,
    noindex: false,
    showInFooter: true,
    footerLabelHe: 'הצהרת נגישות',
    footerOrder: 6,
    interim: true,
    createdAt: new Date('2026-12-14T00:00:00Z'),
    updatedAt: new Date('2026-12-14T00:00:00Z'),
  };
  const tx = {
    $queryRaw: async () => [{ id: 7 }],
    infoPage: { findUnique: async () => page, delete: async () => page, update: async () => page },
  };
  const prisma = { $transaction: async (fn: (t: unknown) => unknown) => fn(tx) };
  const cache = { invalidate: async () => undefined };
  const service = new ContentAdminService(prisma as never, { record: async () => undefined } as never, cache as never);
  const meta = { actorId: 1, ip: null, userAgent: null } as never;
  const input = {
    slug: 'accessibility',
    titleHe: 'הצהרת נגישות',
    bodyHtml: '<p>x</p>',
    metaDescriptionHe: null,
    published: true,
    noindex: false,
    showInFooter: true,
    footerLabelHe: 'הצהרת נגישות',
    footerOrder: 6,
  };
  const expected = page.updatedAt.toISOString();
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as HttpException).getResponse();
    }
    throw new Error('should have been refused');
  };

  it('cannot be deleted', async () => {
    expect(await refusal(service.deletePage(7, meta))).toMatchObject({ code: 'system_page' });
  });

  it('cannot change its slug', async () => {
    expect(await refusal(service.updatePage(7, { ...input, slug: 'zz-a11y' }, expected, meta))).toMatchObject({
      code: 'system_page',
      field: 'slug',
    });
  });

  it('cannot be unpublished', async () => {
    expect(await refusal(service.updatePage(7, { ...input, published: false }, expected, meta))).toMatchObject({
      code: 'system_page',
      field: 'published',
    });
  });
});
