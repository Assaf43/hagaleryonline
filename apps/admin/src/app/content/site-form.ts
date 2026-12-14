import type { AdminSiteContent, AdminSiteContentInput } from '@hg/models';

/** The "פרטי האתר" form (strings only; the coordinator fields are optional). */
export interface SiteForm {
  supportPhone: string;
  supportEmail: string;
  whatsapp: string;
  shippingHtml: string;
  a11yCoordinatorName: string;
  a11yCoordinatorPhone: string;
  a11yCoordinatorEmail: string;
}

export const PHONE = /^\+?[0-9][0-9 -]{4,18}[0-9]$/;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const WHATSAPP = /^[1-9][0-9]{7,14}$/;
export const COORDINATOR_NAME_MAX = 100;

export const toSiteForm = (s: AdminSiteContent): SiteForm => ({
  supportPhone: s.supportPhone,
  supportEmail: s.supportEmail,
  whatsapp: s.whatsapp,
  shippingHtml: s.shippingHtml,
  a11yCoordinatorName: s.a11yCoordinatorName ?? '',
  a11yCoordinatorPhone: s.a11yCoordinatorPhone ?? '',
  a11yCoordinatorEmail: s.a11yCoordinatorEmail ?? '',
});

/** Messages for the optional coordinator fields: an empty field is fine. */
export function coordinatorErrors(f: SiteForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = f.a11yCoordinatorName.trim();
  const phone = f.a11yCoordinatorPhone.trim();
  const email = f.a11yCoordinatorEmail.trim();
  if (name.length > COORDINATOR_NAME_MAX) errors['a11yCoordinatorName'] = 'השם ארוך מדי (עד 100 תווים).';
  if (phone && !PHONE.test(phone)) errors['a11yCoordinatorPhone'] = 'מספר הטלפון לא תקין.';
  if (email && !EMAIL.test(email)) errors['a11yCoordinatorEmail'] = 'כתובת הדוא״ל לא תקינה.';
  return errors;
}

const orNull = (value: string) => value.trim() || null;

export function siteInput(f: SiteForm, expectedUpdatedAt: string): AdminSiteContentInput {
  return {
    supportPhone: f.supportPhone.trim(),
    supportEmail: f.supportEmail.trim(),
    whatsapp: f.whatsapp.trim(),
    shippingHtml: f.shippingHtml,
    a11yCoordinatorName: orNull(f.a11yCoordinatorName),
    a11yCoordinatorPhone: orNull(f.a11yCoordinatorPhone),
    a11yCoordinatorEmail: orNull(f.a11yCoordinatorEmail),
    expectedUpdatedAt,
  };
}
