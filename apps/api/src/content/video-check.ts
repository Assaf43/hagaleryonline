/**
 * Whether a file is an MP4 by its content (D3 banner videos): the first box is `ftyp` with an MP4-family major brand.
 * The browser decides whether it can play the codec; the admin asks for H.264, which every browser plays.
 */
import { CONTENT_VIDEO } from '@hg/models';

const MP4_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash', 'MSNV']);

export function isMp4(file: Buffer): boolean {
  if (file.length < 12) return false;
  if (file.toString('latin1', 4, 8) !== 'ftyp') return false;
  return MP4_BRANDS.has(file.toString('latin1', 8, 12));
}

/**
 * The display size of an MP4's first video track, read from its `tkhd` box (moov → trak → tkhd), with a 90° / 270°
 * rotation in the track matrix applied (phones store a portrait video as a rotated landscape one). Null when the file
 * has no readable track size.
 */
export function mp4Size(file: Buffer): { width: number; height: number } | null {
  for (const moov of boxes(file, 0, file.length, 'moov'))
    for (const trak of boxes(file, moov.start, moov.end, 'trak'))
      for (const tkhd of boxes(file, trak.start, trak.end, 'tkhd')) {
        const version = file[tkhd.start];
        const matrix = tkhd.start + 4 + (version === 1 ? 32 : 20) + 16;
        const sizeAt = matrix + 36;
        if (sizeAt + 8 > tkhd.end) continue;
        const width = file.readUInt32BE(sizeAt) >>> 16;
        const height = file.readUInt32BE(sizeAt + 4) >>> 16;
        if (!width || !height) continue;
        const a = file.readInt32BE(matrix);
        const b = file.readInt32BE(matrix + 4);
        const rotated = a === 0 && Math.abs(b) === 0x10000;
        return rotated ? { width: height, height: width } : { width, height };
      }
  return null;
}

/** The boxes of one type between `from` and `to`, each with its body range (after the size / type header). */
function* boxes(file: Buffer, from: number, to: number, type: string): Generator<{ start: number; end: number }> {
  let at = from;
  while (at + 8 <= to) {
    let size = file.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = Number(file.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header || at + size > to) return;
    if (file.toString('latin1', at + 4, at + 8) === type) yield { start: at + header, end: at + size };
    at += size;
  }
}

/** Whether a width × height is 16:9 within 1% (D3 rule: one banner video, shown whole on every screen). */
export function isSixteenNine(width: number, height: number): boolean {
  return Math.abs(width / height / (16 / 9) - 1) <= 0.01;
}

/**
 * Why a file cannot be a banner video, or null when it can: an MP4 (`type`), with a readable track size
 * (`unreadable`), 16:9 (`ratio`) and at least 1280 × 720 (`too_small`). Used by the admin upload and the demo.
 */
export function bannerVideoProblem(file: Buffer): 'type' | 'unreadable' | 'ratio' | 'too_small' | null {
  if (!isMp4(file)) return 'type';
  const size = mp4Size(file);
  if (!size) return 'unreadable';
  if (!isSixteenNine(size.width, size.height)) return 'ratio';
  if (size.width < CONTENT_VIDEO.minWidth || size.height < CONTENT_VIDEO.minHeight) return 'too_small';
  return null;
}
