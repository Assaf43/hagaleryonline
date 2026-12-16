-- Design round D1b (decisions 115-116): "רב מכר" tag set by the admin.
-- AlterTable
ALTER TABLE "products" ADD COLUMN     "bestseller" BOOLEAN NOT NULL DEFAULT false;

-- A product is shown only with a clean product photo (CUTOUT, decision 116). So that nothing shown today
-- disappears, the first photo of every product that has photos but no clean one becomes its clean photo.
-- Idempotent: a second run finds no such product.
UPDATE "images" SET "kind" = 'cutout'
WHERE "id" IN (
  SELECT DISTINCT ON (i."product_id") i."id"
  FROM "images" i
  WHERE NOT EXISTS (SELECT 1 FROM "images" c WHERE c."product_id" = i."product_id" AND c."kind" = 'cutout')
  ORDER BY i."product_id", i."sort_order", i."id"
);
