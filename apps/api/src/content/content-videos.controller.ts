import { Controller, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CONTENT_VIDEO, type AdminContentVideo } from '@hg/models';
import type { RequestMeta } from '../auth/auth.service.js';
import {
  Admin,
  AdminAuthGuard,
  ClientMeta,
  RequirePermission,
  SameOriginGuard,
  type AdminContext,
} from '../auth/guards.js';
import { ContentVideosService } from './content-videos.service.js';

/** The part of multer's file object we use. */
type UploadedBytes = { buffer: Buffer };

/**
 * Banner video upload (D3 follow-up): multipart field `file`, content.manage. Uploads over the size limit are cut off
 * by multer (413); a file that is not an MP4 is 400 `invalid` on `file` with the reason in `value`.
 */
@Controller('admin/content/videos')
@UseGuards(SameOriginGuard, AdminAuthGuard)
@RequirePermission('content.manage')
export class ContentVideosController {
  constructor(private readonly videos: ContentVideosService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: CONTENT_VIDEO.maxBytes, files: 1, fields: 5 } }))
  upload(
    @UploadedFile() file: UploadedBytes | undefined,
    @Admin() admin: AdminContext,
    @ClientMeta() client: RequestMeta,
  ): Promise<AdminContentVideo> {
    return this.videos.upload(file?.buffer ?? Buffer.alloc(0), { actorId: admin.user.id, ip: client.ip });
  }
}
