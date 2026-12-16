-- Design round D3 (decision 120): the new default home page. A separate migration from the one that added the enum
-- values, because PostgreSQL cannot use a new enum value inside the transaction that added it.
--
-- Only a page that still holds exactly the five default rows of 20261117160000_home_sections (nobody edited it) is
-- replaced; an edited home page is never touched. The rows below are also what `demo-catalog remove` restores when it
-- has no state file (`apps/api/src/demo/default-home.ts` reads this INSERT).
DO $$
BEGIN
  IF (SELECT count(*) FROM "home_sections") = 5
     AND EXISTS (SELECT 1 FROM "home_sections" WHERE "id" = 1 AND "sort_order" = 0 AND "kind" = 'hero' AND "title_he" IS NULL AND "visible" AND "config" = '{"bannerIds": []}'::jsonb)
     AND EXISTS (SELECT 1 FROM "home_sections" WHERE "id" = 2 AND "sort_order" = 1 AND "kind" = 'trust' AND "title_he" IS NULL AND "visible" AND "config" = '{}'::jsonb)
     AND EXISTS (SELECT 1 FROM "home_sections" WHERE "id" = 3 AND "sort_order" = 2 AND "kind" = 'rooms' AND "title_he" IS NULL AND "visible" AND "config" = '{}'::jsonb)
     AND EXISTS (SELECT 1 FROM "home_sections" WHERE "id" = 4 AND "sort_order" = 3 AND "kind" = 'products' AND "title_he" = 'הנמכרים ביותר' AND "visible" AND "config" = '{"source": {"kind": "bestsellers"}, "count": 4}'::jsonb)
     AND EXISTS (SELECT 1 FROM "home_sections" WHERE "id" = 5 AND "sort_order" = 4 AND "kind" = 'products' AND "title_he" = 'חדש באתר' AND "visible" AND "config" = '{"source": {"kind": "newest"}, "count": 4}'::jsonb)
  THEN
    DELETE FROM "home_sections";
INSERT INTO "home_sections" ("id", "sort_order", "kind", "title_he", "visible", "config", "updated_at")
VALUES
  (6, 0, 'category_strip', NULL, true, '{"categoryIds": [], "newTile": true, "saleTile": true}', CURRENT_TIMESTAMP),
  (7, 1, 'hero', NULL, true, '{"bannerIds": []}', CURRENT_TIMESTAMP),
  (8, 2, 'products', 'במבצע עכשיו', true, '{"source": {"kind": "sale"}, "count": 8, "layout": "row"}', CURRENT_TIMESTAMP),
  (9, 3, 'products', 'הנמכרים ביותר', true, '{"source": {"kind": "bestsellers"}, "count": 8, "layout": "row"}', CURRENT_TIMESTAMP),
  (10, 4, 'room_cards', 'קנייה לפי חדר', true, '{}', CURRENT_TIMESTAMP),
  (11, 5, 'products', 'חדש באתר', true, '{"source": {"kind": "newest"}, "count": 8, "layout": "row"}', CURRENT_TIMESTAMP),
  (12, 6, 'newsletter', NULL, true, '{}', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
    PERFORM setval(pg_get_serial_sequence('home_sections', 'id'), GREATEST((SELECT MAX("id") FROM "home_sections"), 12));
  END IF;
END
$$;
