-- Accessibility statement (9d-1): coordinator details on the site details row and a locked system page.
-- Expand-only: three nullable columns and one inserted row.
ALTER TABLE "site_content" ADD COLUMN "a11y_coordinator_name" TEXT;
ALTER TABLE "site_content" ADD COLUMN "a11y_coordinator_phone" TEXT;
ALTER TABLE "site_content" ADD COLUMN "a11y_coordinator_email" TEXT;

-- System page (systemKey = slug): published, noindex while interim, in the footer after the other system pages.
INSERT INTO "info_pages" ("slug", "system_key", "title_he", "body_html", "meta_description_he", "published", "noindex", "show_in_footer", "footer_label_he", "footer_order", "interim", "updated_at")
VALUES ('accessibility', 'accessibility', 'הצהרת נגישות', '<p>אנו רואים חשיבות רבה במתן שירות שוויוני לכל הלקוחות, ופועלים כדי שהאתר יהיה נגיש גם לאנשים עם מוגבלות. זהו נוסח זמני של הצהרת הנגישות.</p><h2>התקן</h2><p>האתר מותאם לדרישות תקן ישראלי 5568 ולהנחיות WCAG 2.2 ברמה AA.</p><h2>מה נבדק ואיך</h2><p>האתר נבדק בבדיקות אוטומטיות, בניווט במקלדת בלבד, בקורא מסך ובהגדלת תצוגה, במחשב, בטאבלט ובטלפון, בתצוגה בהירה וכהה.</p><h2>פערים ידועים</h2><p>הבדיקה המלאה בעיצומה. פערים שיימצאו יפורטו כאן עם מועד התיקון.</p><h2>תאריך הבדיקה האחרונה</h2><p>יעודכן עם סיום הבדיקה.</p><h2>פנייה בנושא נגישות</h2><p>נתקלתם בבעיה? נשמח לשמוע ולתקן. פנו לרכז/ת הנגישות בפרטים שבהמשך, או דרך עמוד יצירת הקשר באתר.</p>', 'הצהרת הנגישות של האתר: התקן, מה נבדק, פערים ידועים ופרטי רכז/ת הנגישות.', true, true, true, 'הצהרת נגישות', 6, true, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;
