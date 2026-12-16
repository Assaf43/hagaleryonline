import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { CONTENT_VIDEO } from '@hg/models';
import { bannerVideoProblem } from '../content/video-check.js';
import type { DemoPhoto, DemoVideo } from './demo-types.js';

/** Hosts the manifest may download from (decision 114). `plus.unsplash.com` (paid Unsplash+) is not among them. */
export const ALLOWED_PHOTO_HOSTS: readonly string[] = [
  'unsplash.com',
  'images.unsplash.com',
  'pexels.com',
  'images.pexels.com',
];
const REQUEST_TIMEOUT_MS = 30_000;
const PARALLEL = 4;
const MAX_REDIRECTS = 3;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const FORMATS: Record<string, string> = { jpg: 'jpeg', png: 'png', webp: 'webp' };

export interface FetchResult {
  downloaded: number;
  skipped: number;
  failed: string[];
  /** Why each failed id failed. */
  reasons: Record<string, string>;
  /** Bytes written by this run. */
  bytes: number;
}

export function isAllowedPhotoUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && ALLOWED_PHOTO_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Pads a photo to a square (JPEG) instead of cropping it (manifest `squareFit: 'pad'`, D2): the product stays whole
 * and the added bands take the colour of the photo's top-left corner (the plain wall or floor around it). Turned
 * upright first, so the padding goes on the visible sides.
 */
export async function padToSquare(input: Buffer): Promise<Buffer> {
  const upright = await sharp(input).rotate().toBuffer();
  const { width = 0, height = 0 } = await sharp(upright).metadata();
  const side = Math.max(width, height);
  const corner = await sharp(upright)
    .extract({ left: 0, top: 0, width: Math.max(1, Math.min(8, width)), height: Math.max(1, Math.min(8, height)) })
    .stats();
  const [r, g, b] = corner.channels.map((c) => Math.round(c.mean));
  const left = Math.floor((side - width) / 2);
  const top = Math.floor((side - height) / 2);
  return sharp(upright)
    .extend({
      left,
      right: side - width - left,
      top,
      bottom: side - height - top,
      background: { r: r ?? 255, g: g ?? r ?? 255, b: b ?? r ?? 255 },
    })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/**
 * Downloads exactly the manifest into `<dir>/photos/<id>.<ext>` (extension from the response content type), skipping
 * files already there. Each file is checked to be a real image and written under a temp name, then renamed. Only
 * allow-listed hosts are contacted. No network access happens other than through `fetchImpl`.
 */
export async function fetchPhotos(
  manifest: readonly DemoPhoto[],
  dir: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchResult> {
  const photosDir = join(dir, 'photos');
  await mkdir(photosDir, { recursive: true });
  const existing = new Set<string>();
  for (const name of await readdir(photosDir)) {
    const dot = name.lastIndexOf('.');
    if (dot > 0 && name.slice(dot + 1) in FORMATS && (await stat(join(photosDir, name))).size > 0) {
      existing.add(name.slice(0, dot));
    }
  }
  const result: FetchResult = { downloaded: 0, skipped: 0, failed: [], reasons: {}, bytes: 0 };
  const queue = [...manifest];

  async function one(photo: DemoPhoto): Promise<void> {
    if (existing.has(photo.id)) {
      result.skipped++;
      return;
    }
    const fail = (reason: string): void => {
      result.failed.push(photo.id);
      result.reasons[photo.id] = reason;
    };
    if (!ID_PATTERN.test(photo.id)) return fail('invalid photo id');
    if (!isAllowedPhotoUrl(photo.downloadUrl)) return fail('host not allowed');
    let tmp: string | null = null;
    try {
      let current = photo.downloadUrl;
      let res: Response;
      for (let hop = 0; ; hop++) {
        res = await fetchImpl(current, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: 'manual' });
        if (res.status < 300 || res.status >= 400) break;
        const location = res.headers.get('location');
        if (hop >= MAX_REDIRECTS || !location) throw new Error('too many redirects or no Location');
        current = new URL(location, current).toString();
        if (!isAllowedPhotoUrl(current)) throw new Error('redirected to a host that is not allowed');
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      const ext = EXTENSIONS[type];
      if (!ext) throw new Error(`unexpected content type ${type}`);
      let bytes: Buffer = Buffer.from(await res.arrayBuffer());
      const meta = await sharp(bytes).metadata();
      if (meta.format !== FORMATS[ext] || !meta.width || !meta.height) throw new Error('not the image it claims to be');
      let fileExt = ext;
      if (photo.squareFit === 'pad') {
        bytes = await padToSquare(bytes);
        fileExt = 'jpg';
      }
      tmp = join(photosDir, `${photo.id}.${fileExt}.part`);
      await writeFile(tmp, bytes);
      await rename(tmp, join(photosDir, `${photo.id}.${fileExt}`));
      tmp = null;
      result.downloaded++;
      result.bytes += bytes.length;
    } catch (error) {
      fail(error instanceof Error ? error.message : 'failed');
      if (tmp) await rm(tmp, { force: true });
    }
  }

  async function worker(): Promise<void> {
    for (let photo = queue.shift(); photo; photo = queue.shift()) await one(photo);
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
  return result;
}

/** The host banner videos come from (D3 follow-up): Pexels' file server, nothing else. */
export const ALLOWED_VIDEO_HOSTS: readonly string[] = ['videos.pexels.com'];

export function isAllowedVideoUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && ALLOWED_VIDEO_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Downloads the demo banner videos into `<dir>/videos/<id>.mp4`, skipping files already there. Only the allow-listed
 * host is contacted (redirects included); each file must be an MP4 (`isMp4`) within `CONTENT_VIDEO.maxBytes`, and is
 * written under a temp name, then renamed.
 */
export async function fetchVideos(
  videos: readonly DemoVideo[],
  dir: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchResult> {
  const videosDir = join(dir, 'videos');
  await mkdir(videosDir, { recursive: true });
  const result: FetchResult = { downloaded: 0, skipped: 0, failed: [], reasons: {}, bytes: 0 };
  for (const video of videos) {
    const target = join(videosDir, `${video.id}.mp4`);
    const fail = (reason: string): void => {
      result.failed.push(video.id);
      result.reasons[video.id] = reason;
    };
    if (!ID_PATTERN.test(video.id)) {
      fail('invalid video id');
      continue;
    }
    if (
      await stat(target).then(
        (s) => s.size > 0,
        () => false,
      )
    ) {
      result.skipped++;
      continue;
    }
    if (!isAllowedVideoUrl(video.downloadUrl)) {
      fail('host not allowed');
      continue;
    }
    const tmp = `${target}.part`;
    try {
      let current = video.downloadUrl;
      let res: Response;
      for (let hop = 0; ; hop++) {
        res = await fetchImpl(current, { signal: AbortSignal.timeout(4 * REQUEST_TIMEOUT_MS), redirect: 'manual' });
        if (res.status < 300 || res.status >= 400) break;
        const location = res.headers.get('location');
        if (hop >= MAX_REDIRECTS || !location) throw new Error('too many redirects or no Location');
        current = new URL(location, current).toString();
        if (!isAllowedVideoUrl(current)) throw new Error('redirected to a host that is not allowed');
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > CONTENT_VIDEO.maxBytes) throw new Error('larger than the banner video limit');
      const problem = bannerVideoProblem(bytes);
      if (problem) throw new Error(`not a banner video (${problem}: an MP4, 16:9, at least 1280 × 720)`);
      await writeFile(tmp, bytes);
      await rename(tmp, target);
      result.downloaded++;
      result.bytes += bytes.length;
    } catch (error) {
      fail(error instanceof Error ? error.message : 'failed');
      await rm(tmp, { force: true });
    }
  }
  return result;
}
