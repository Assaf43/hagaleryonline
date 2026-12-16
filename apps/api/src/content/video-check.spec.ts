import { describe, expect, it } from 'vitest';
import { isMp4, isSixteenNine, mp4Size } from './video-check.js';
import { testMp4 } from './mp4-fixture.js';

const box = (brand: string) =>
  Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`, 'latin1'), Buffer.alloc(12)]);

describe('isMp4', () => {
  it('accepts MP4-family brands', () => {
    for (const brand of ['isom', 'mp42', 'avc1', 'M4V ']) expect(isMp4(box(brand))).toBe(true);
  });

  it('refuses other files', () => {
    expect(isMp4(Buffer.alloc(0))).toBe(false);
    expect(isMp4(box('qt  '))).toBe(false);
    expect(isMp4(Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1'))).toBe(false);
    expect(isMp4(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
  });
});

describe('mp4Size / isSixteenNine', () => {
  it('reads the track size, both tkhd versions', () => {
    expect(mp4Size(testMp4(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(mp4Size(testMp4(1280, 720, { version: 1 }))).toEqual({ width: 1280, height: 720 });
  });

  it('applies a 90° rotation (a phone portrait video stored as landscape)', () => {
    expect(mp4Size(testMp4(1920, 1080, { rotate: true }))).toEqual({ width: 1080, height: 1920 });
  });

  it('gives null without a track size', () => {
    expect(mp4Size(testMp4(0, 0))).toBeNull();
    expect(mp4Size(Buffer.from('\x00\x00\x00\x18ftypisom', 'latin1'))).toBeNull();
  });

  it('accepts 16:9 within 1% only', () => {
    expect(isSixteenNine(1920, 1080)).toBe(true);
    expect(isSixteenNine(3840, 2160)).toBe(true);
    expect(isSixteenNine(2400, 1350)).toBe(true);
    expect(isSixteenNine(1080, 1920)).toBe(false);
    expect(isSixteenNine(2160, 3840)).toBe(false);
    expect(isSixteenNine(1600, 1200)).toBe(false);
    expect(isSixteenNine(2560, 1080)).toBe(false);
  });
});
