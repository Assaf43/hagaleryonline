import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { DemoPhoto } from './demo-types.js';

/** Hosts the manifest may download from (decision 114). `plus.unsplash.com` (paid Unsplash+) is not among them. */
export const ALLOWED_PHOTO_HOSTS: readonly string[] = [
  'unsplash.com',
  'images.unsplash.com',
  'pexels.com',
  'images.pexels.com',
];
const REQUEST_TIMEOUT_MS = 30_000;
const PARALLEL = 4;
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const FORMATS: Record<string, string> = { jpg: 'jpeg', png: 'png', webp: 'webp' };

export interface FetchResult {
  downloaded: number;
  skipped: number;
  failed: string[];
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
  const result: FetchResult = { downloaded: 0, skipped: 0, failed: [], bytes: 0 };
  const queue = [...manifest];

  async function one(photo: DemoPhoto): Promise<void> {
    if (existing.has(photo.id)) {
      result.skipped++;
      return;
    }
    if (!isAllowedPhotoUrl(photo.downloadUrl)) {
      result.failed.push(photo.id);
      return;
    }
    let tmp: string | null = null;
    try {
      const res = await fetchImpl(photo.downloadUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (res.url && !isAllowedPhotoUrl(res.url)) throw new Error('redirected to a host that is not allowed');
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      const ext = EXTENSIONS[type];
      if (!ext) throw new Error(`unexpected content type ${type}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const meta = await sharp(bytes).metadata();
      if (meta.format !== FORMATS[ext] || !meta.width || !meta.height) throw new Error('not the image it claims to be');
      tmp = join(photosDir, `${photo.id}.${ext}.part`);
      await writeFile(tmp, bytes);
      await rename(tmp, join(photosDir, `${photo.id}.${ext}`));
      tmp = null;
      result.downloaded++;
      result.bytes += bytes.length;
    } catch {
      result.failed.push(photo.id);
      if (tmp) await rm(tmp, { force: true });
    }
  }

  async function worker(): Promise<void> {
    for (let photo = queue.shift(); photo; photo = queue.shift()) await one(photo);
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
  return result;
}
