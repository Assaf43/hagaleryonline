import { readdir, readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { CONTENT_IMAGE } from '@hg/models';
import { copyKey, defaultWidth, ImageRejected, processImage } from '../media/image-processor.js';
import { imageFiles, originalKey } from '../media/image-urls.js';
import type { StorageProvider } from '../media/storage.js';

export type DemoImageKind = 'product' | 'content';

/** A demo photo after processing: what an `images` / `content_images` row needs. */
export interface StoredDemoImage {
  photoId: string;
  storageKey: string;
  widths: number[];
  width: number;
  height: number;
  originalExt: string;
  /** Public URL of the default size (WebP). */
  url: string;
}

const PHOTO_EXTENSIONS = ['jpg', 'png', 'webp'];
const PARALLEL = 4;

/** `demo/products/<photo id>` or `demo/content/<photo id>` (spec §5: the `demo/` prefix marks every demo file). */
export const demoStorageKey = (kind: DemoImageKind, photoId: string) =>
  `demo/${kind === 'product' ? 'products' : 'content'}/${photoId}`;

/** Every file key of a stored demo photo (public copies and the private original), for deletion. */
export function demoImageFiles(image: Pick<StoredDemoImage, 'storageKey' | 'widths' | 'originalExt'>) {
  return [
    ...imageFiles(image).filter((f) => f.visibility === 'public'),
    { key: originalKey(image.storageKey, image.originalExt), visibility: 'private' as const },
  ];
}

/**
 * Finds the downloaded file of each photo id (`<dir>/photos/<id>.<jpg|png|webp>`, as `fetch` writes them). Throws one
 * error naming every missing id; nothing is read or written.
 */
export async function locateDemoPhotos(sourceDir: string, ids: readonly string[]): Promise<Map<string, string>> {
  const photosDir = join(sourceDir, 'photos');
  let names: string[] = [];
  try {
    names = await readdir(photosDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const byId = new Map<string, string>();
  for (const name of names) {
    const ext = extname(name).slice(1);
    if (PHOTO_EXTENSIONS.includes(ext)) byId.set(basename(name, `.${ext}`), join(photosDir, name));
  }
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0)
    throw new Error(
      `${missing.length} demo photo(s) missing in ${photosDir}: ${missing.join(', ')}. Run \`demo-catalog fetch\` first.`,
    );
  return new Map(ids.map((id) => [id, byId.get(id)!]));
}

/**
 * Processes one demo photo exactly like an admin upload (product photos: the catalog widths; content photos:
 * `CONTENT_IMAGE`) and stores it under `demo/…`: the original privately, WebP + AVIF copies publicly. When a write
 * fails, the files this call wrote are deleted before the error is thrown.
 */
export async function storeDemoImage(
  storage: StorageProvider,
  photoPath: string,
  kind: DemoImageKind,
): Promise<StoredDemoImage> {
  const photoId = basename(photoPath, extname(photoPath));
  const input = await readFile(photoPath);
  let processed;
  try {
    processed = await processImage(
      input,
      kind === 'content' ? { widths: CONTENT_IMAGE.widths, minLongSide: CONTENT_IMAGE.minLongSide } : {},
    );
  } catch (e) {
    if (e instanceof ImageRejected) throw new Error(`Demo photo ${photoId} rejected: ${e.problem}`);
    throw e;
  }
  const storageKey = demoStorageKey(kind, photoId);
  const widths = processed.copies.map((c) => c.width);
  const image: StoredDemoImage = {
    photoId,
    storageKey,
    widths,
    width: processed.width,
    height: processed.height,
    originalExt: processed.originalExt,
    url: storage.publicUrl(copyKey(storageKey, defaultWidth(widths), 'webp')),
  };
  try {
    await storage.put(originalKey(storageKey, processed.originalExt), input, 'private');
    for (const copy of processed.copies) {
      await storage.put(copyKey(storageKey, copy.width, 'webp'), copy.webp, 'public');
      await storage.put(copyKey(storageKey, copy.width, 'avif'), copy.avif, 'public');
    }
  } catch (e) {
    await storage.remove(demoImageFiles(image)).catch(() => undefined);
    throw e;
  }
  return image;
}

/**
 * Stores many photos, a few at a time. If any fails, the others still finish, then every file of this call is deleted
 * and one error names the failed ids.
 */
export async function storeDemoImages(
  storage: StorageProvider,
  files: Map<string, string>,
  kind: DemoImageKind,
): Promise<Map<string, StoredDemoImage>> {
  const queue = [...files.entries()];
  const stored = new Map<string, StoredDemoImage>();
  const failed: string[] = [];
  async function worker(): Promise<void> {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [id, path] = next;
      try {
        stored.set(id, await storeDemoImage(storage, path, kind));
      } catch (e) {
        failed.push(`${id} (${e instanceof Error ? e.message : String(e)})`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
  if (failed.length > 0) {
    await removeDemoImages(storage, [...stored.values()]);
    throw new Error(`Could not store ${failed.length} demo photo(s): ${failed.join('; ')}`);
  }
  return stored;
}

/** Deletes the files of stored demo photos; a failure is ignored (it leaves only orphan files under `demo/`). */
export async function removeDemoImages(storage: StorageProvider, images: StoredDemoImage[]): Promise<void> {
  await storage.remove(images.flatMap(demoImageFiles)).catch(() => undefined);
}
