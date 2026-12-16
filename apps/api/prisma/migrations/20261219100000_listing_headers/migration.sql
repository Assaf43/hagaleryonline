-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "header_image_id" INTEGER,
ADD COLUMN     "intro_he" TEXT;

-- AlterTable
ALTER TABLE "rooms" ADD COLUMN     "header_image_id" INTEGER,
ADD COLUMN     "intro_he" TEXT;

-- CreateIndex
CREATE INDEX "categories_header_image_id_idx" ON "categories"("header_image_id");

-- CreateIndex
CREATE INDEX "rooms_header_image_id_idx" ON "rooms"("header_image_id");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_header_image_id_fkey" FOREIGN KEY ("header_image_id") REFERENCES "content_images"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_header_image_id_fkey" FOREIGN KEY ("header_image_id") REFERENCES "content_images"("id") ON DELETE SET NULL ON UPDATE CASCADE;

