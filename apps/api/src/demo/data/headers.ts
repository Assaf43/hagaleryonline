import type { DemoHeader } from '../demo-types.js';

/**
 * Page headers for the demo (D4, spec §6.7): every room gets an intro and a wide photo (the demo's own banner photos,
 * already stored for the home page); two furniture types show the other layouts — beds with a photo, sofas with an
 * intro only. Our own wording.
 */
export const DEMO_HEADERS: DemoHeader[] = [
  {
    table: 'room',
    slug: 'living-room',
    introHe:
      'ספות, כורסאות ושולחנות לסלון שנעים לחזור אליו בסוף היום. לכל דגם מידות מלאות, כדי לבחור בביטחון מה נכנס לחלל שלכם.',
    photo: 'banner-sale',
  },
  {
    table: 'room',
    slug: 'bedroom',
    introHe: 'מיטות, שידות וארונות לחדר שינה רגוע ומסודר. כל דגם עם מידות מלאות, כדי לדעת מראש שהכול נכנס.',
    photo: 'banner-bedroom',
  },
  {
    table: 'room',
    slug: 'dining',
    introHe: 'שולחנות, כיסאות וויטרינות לפינת אוכל שמזמינה לשבת עוד קצת, מארוחת בוקר מהירה ועד ארוחת שישי.',
    photo: 'banner-dining',
  },
  {
    table: 'room',
    slug: 'home-office',
    introHe: 'שולחנות עבודה, כיסאות נוחים וספריות לפינת עבודה שקטה בבית, גם כשהמקום קטן.',
    photo: 'banner-office',
  },
  {
    table: 'room',
    slug: 'kids',
    introHe: 'מיטות, שולחנות ופתרונות אחסון לחדר ילדים שמח וחזק, שגדל יחד איתם.',
    photo: 'banner-kids',
  },
  {
    table: 'category',
    slug: 'beds',
    introHe: 'מיטות זוגיות ומיטות יחיד, עם ארגז מצעים או בלעדיו, בגדלי המזרן הנפוצים ובמידות מלאות.',
    photo: 'landing-bedroom-sale',
  },
  {
    table: 'category',
    slug: 'sofas',
    introHe: 'ספות תלת-מושביות, פינתיות ומודולריות, עם רוחב, עומק וגובה מושב לכל דגם.',
  },
];
