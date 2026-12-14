import type { AdminSiteContent } from '@hg/models';
import { coordinatorErrors, siteInput, toSiteForm } from './site-form';

const saved: AdminSiteContent = {
  supportPhone: '03-1234567',
  supportEmail: 'help@example.test',
  whatsapp: '972501234567',
  shippingHtml: '<p>x</p>',
  a11yCoordinatorName: null,
  a11yCoordinatorPhone: null,
  a11yCoordinatorEmail: null,
  interim: false,
  updatedAt: '2026-12-14T10:00:00.000Z',
};

describe('site form: accessibility coordinator', () => {
  it('binds null from the server as empty fields', () => {
    expect(toSiteForm(saved)).toMatchObject({
      a11yCoordinatorName: '',
      a11yCoordinatorPhone: '',
      a11yCoordinatorEmail: '',
    });
  });

  it('sends empty fields as null and trims the rest', () => {
    const form = { ...toSiteForm(saved), a11yCoordinatorName: ' דנה ', a11yCoordinatorPhone: '  ' };
    expect(siteInput(form, saved.updatedAt)).toMatchObject({
      a11yCoordinatorName: 'דנה',
      a11yCoordinatorPhone: null,
      a11yCoordinatorEmail: null,
      expectedUpdatedAt: saved.updatedAt,
    });
  });

  it('has no errors while the fields are empty (all optional)', () => {
    expect(coordinatorErrors(toSiteForm(saved))).toEqual({});
  });

  it('reuses the phone and e-mail messages and limits the name to 100 characters', () => {
    const form = {
      ...toSiteForm(saved),
      a11yCoordinatorName: 'א'.repeat(101),
      a11yCoordinatorPhone: 'call us',
      a11yCoordinatorEmail: 'nope',
    };
    expect(coordinatorErrors(form)).toEqual({
      a11yCoordinatorName: 'השם ארוך מדי (עד 100 תווים).',
      a11yCoordinatorPhone: 'מספר הטלפון לא תקין.',
      a11yCoordinatorEmail: 'כתובת הדוא"ל לא תקינה.',
    });
  });
});
