-- AlterEnum
ALTER TYPE "promotion_kind" ADD VALUE 'sale_price';

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "at_sale_price" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sale_promotion_id" INTEGER;

-- AlterTable
ALTER TABLE "promotions" ADD COLUMN     "applies_to_sale_prices" BOOLEAN NOT NULL DEFAULT true;

