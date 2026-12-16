-- CreateEnum
CREATE TYPE "banner_overlay" AS ENUM ('none', 'light', 'dark');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "home_section_kind" ADD VALUE 'category_strip';
ALTER TYPE "home_section_kind" ADD VALUE 'room_cards';
ALTER TYPE "home_section_kind" ADD VALUE 'newsletter';

-- AlterTable
ALTER TABLE "banners" ADD COLUMN     "overlay" "banner_overlay" NOT NULL DEFAULT 'none';

