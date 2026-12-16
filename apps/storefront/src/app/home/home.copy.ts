/** Hebrew copy of the home page sections (GEN-04: one file per area). */
export const HERO_COPY = {
  region: 'באנרים ראשיים',
  previous: 'הבאנר הקודם',
  next: 'הבאנר הבא',
  pause: 'עצירת ההחלפה האוטומטית',
  play: 'הפעלת ההחלפה האוטומטית',
  slide: (n: number, total: number) => `באנר ${n} מתוך ${total}`,
} as const;

export const HOME_COPY = {
  allProducts: 'לכל המוצרים',
  stripLabel: 'סוגי רהיטים',
  newTile: 'חדש באתר',
  saleTile: 'מבצעים',
  roomCardsTitle: 'קנייה לפי חדר',
  newsletterTitle: 'הצטרפו לרשימת הדיוור',
  newsletterText: 'מבצעים, דגמים חדשים והשראה לבית, ישירות למייל.',
  pageTitle: 'דף הבית',
} as const;
