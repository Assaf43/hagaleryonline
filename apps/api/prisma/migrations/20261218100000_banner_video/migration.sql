-- AlterTable
ALTER TABLE "banners" ADD COLUMN     "video_id" INTEGER;

-- CreateTable
CREATE TABLE "content_videos" (
    "id" SERIAL NOT NULL,
    "storage_key" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_videos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "content_videos_storage_key_key" ON "content_videos"("storage_key");

-- CreateIndex
CREATE INDEX "banners_video_id_idx" ON "banners"("video_id");

-- AddForeignKey
ALTER TABLE "banners" ADD CONSTRAINT "banners_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "content_videos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

