import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { CONTENT_VIDEO, type AdminContentVideo, type VideoRef } from '@hg/models';
import { AuditService } from '../audit/audit.service.js';
import type { ContentVideo } from '../generated/prisma/client.js';
import { StorageProvider } from '../media/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { recordContentChange, type ContentMeta } from './content-audit.js';
import { invalidImage } from './content-errors.js';
import { bannerVideoProblem, mp4Size } from './video-check.js';

/** The site URL of a stored banner video. */
export function videoRef(storage: StorageProvider, video: ContentVideo): VideoRef {
  return { id: video.id, url: storage.publicUrl(video.storageKey) };
}

/**
 * Banner videos (D3 follow-up, content.manage): one MP4 checked by its content (`isMp4`), 16:9 and at least
 * 1280 × 720 (`mp4Size`; anything else is refused, so a video is never cropped or padded on the site), stored as uploaded,
 * public, under `content/videos/<random>.mp4` (served with `video/mp4`, ranges included). Nothing re-encodes it, so
 * the admin asks for a short, muted H.264 loop. Like content photos, nothing deletes a video in this phase.
 */
@Injectable()
export class ContentVideosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageProvider,
  ) {}

  async upload(file: Buffer, meta: ContentMeta): Promise<AdminContentVideo> {
    if (file.length > CONTENT_VIDEO.maxBytes) throw invalidImage('too_large');
    const problem = bannerVideoProblem(file);
    if (problem) throw invalidImage(problem);
    const size = mp4Size(file)!;

    const storageKey = `content/videos/${randomBytes(9).toString('base64url')}.mp4`;
    await this.storage.put(storageKey, file, 'public');
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.contentVideo.create({ data: { storageKey, bytes: file.length } });
        await recordContentChange(this.audit, tx, meta, 'content.video.create', 'content_video', created.id, null, {
          גודל: `${(file.length / (1024 * 1024)).toFixed(1)} MB`,
          מידות: `${size.width}×${size.height}`,
        });
        return created;
      });
      return { id: row.id, video: videoRef(this.storage, row) };
    } catch (e) {
      await this.storage.remove([{ key: storageKey, visibility: 'public' }]).catch(() => undefined);
      throw e;
    }
  }
}
