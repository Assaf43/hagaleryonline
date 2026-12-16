import { mkdtemp, readdir, readFile, rm, stat, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fetchPhotos, fetchVideos } from './fetch.js';
import type { DemoPhoto, DemoVideo } from './demo-types.js';
import { testMp4 } from '../content/mp4-fixture.js';

function photo(id: string, downloadUrl: string): DemoPhoto {
  return {
    id,
    target: { kind: 'product', slug: 'x' },
    pageUrl: 'https://unsplash.com/photos/x',
    author: 'A',
    authorUrl: 'https://unsplash.com/@a',
    source: 'unsplash',
    licenseName: 'Unsplash License',
    licenseUrl: 'https://unsplash.com/license',
    downloadUrl,
    width: 10,
    height: 10,
  };
}

async function image(format: 'jpeg' | 'png' | 'webp'): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } })
    [format]()
    .toBuffer();
}

const U = 'https://images.unsplash.com/';
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'demo-fetch-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function respond(body: Buffer, type: string): Response {
  return new Response(new Uint8Array(body), { status: 200, headers: { 'content-type': type } });
}

describe('fetchPhotos', () => {
  it('pads a squareFit pad photo to a square JPEG with the corner colour', async () => {
    const wide = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#e0d0c0' } })
      .png()
      .toBuffer();
    const impl = (async () => respond(wide, 'image/png')) as unknown as typeof fetch;
    const r = await fetchPhotos([{ ...photo('w', `${U}w`), squareFit: 'pad' }], dir, impl);
    expect(r).toMatchObject({ downloaded: 1, failed: [] });
    expect(await readdir(join(dir, 'photos'))).toEqual(['w.jpg']);
    const out = sharp(await readFile(join(dir, 'photos', 'w.jpg')));
    expect(await out.metadata()).toMatchObject({ format: 'jpeg', width: 40, height: 40 });
    const { channels } = await out.extract({ left: 0, top: 0, width: 40, height: 4 }).stats();
    expect(channels.slice(0, 3).map((c) => Math.round(c.mean / 8))).toEqual([28, 26, 24]);
  });

  it('downloads allow-listed photos with the extension from the content type', async () => {
    const jpg = await image('jpeg');
    const png = await image('png');
    const webp = await image('webp');
    const bodies: Record<string, [Buffer, string]> = {
      [`${U}a`]: [jpg, 'image/jpeg'],
      'https://images.pexels.com/b': [png, 'image/png'],
      'https://pexels.com/c': [webp, 'image/webp'],
    };
    const calls: string[] = [];
    const impl = (async (url: string) => {
      calls.push(url);
      const [b, t] = bodies[url]!;
      return respond(b, t);
    }) as unknown as typeof fetch;
    const manifest = [
      photo('a', `${U}a`),
      photo('b', 'https://images.pexels.com/b'),
      photo('c', 'https://pexels.com/c'),
    ];
    const r = await fetchPhotos(manifest, dir, impl);
    expect(r).toMatchObject({ downloaded: 3, skipped: 0, failed: [] });
    expect(r.bytes).toBe(jpg.length + png.length + webp.length);
    expect((await readdir(join(dir, 'photos'))).sort()).toEqual(['a.jpg', 'b.png', 'c.webp']);
  });

  it('refuses other hosts and plus.unsplash.com without a request or a file', async () => {
    let called = 0;
    const impl = (async () => {
      called++;
      return respond(await image('jpeg'), 'image/jpeg');
    }) as unknown as typeof fetch;
    const r = await fetchPhotos(
      [
        photo('evil', 'https://example.com/a.jpg'),
        photo('plus', 'https://plus.unsplash.com/a'),
        photo('http', 'http://images.unsplash.com/a'),
        photo('lookalike', 'https://images.unsplash.com.evil.com/a'),
      ],
      dir,
      impl,
    );
    expect(called).toBe(0);
    expect(r.downloaded).toBe(0);
    expect(r.failed.sort()).toEqual(['evil', 'http', 'lookalike', 'plus']);
    await expect(readdir(join(dir, 'photos'))).resolves.toEqual([]);
  });

  it('skips an existing non-empty file, re-downloads an empty one', async () => {
    await mkdir(join(dir, 'photos'), { recursive: true });
    await writeFile(join(dir, 'photos', 'a.jpg'), 'x');
    await writeFile(join(dir, 'photos', 'b.jpg'), '');
    const jpg = await image('jpeg');
    let called = 0;
    const impl = (async () => {
      called++;
      return respond(jpg, 'image/jpeg');
    }) as unknown as typeof fetch;
    const r = await fetchPhotos([photo('a', `${U}a`), photo('b', `${U}b`)], dir, impl);
    expect(r).toMatchObject({ downloaded: 1, skipped: 1, failed: [] });
    expect(called).toBe(1);
    expect((await stat(join(dir, 'photos', 'b.jpg'))).size).toBe(jpg.length);
  });

  it('rejects a wrong content type, non-image bytes and HTTP errors; leaves no file or temp file', async () => {
    const jpg = await image('jpeg');
    const impl = (async (url: string) => {
      if (url.endsWith('type')) return respond(jpg, 'text/html');
      if (url.endsWith('bytes')) return respond(Buffer.from('not an image'), 'image/jpeg');
      if (url.endsWith('mismatch')) return respond(await image('png'), 'image/jpeg');
      return new Response('no', { status: 404 });
    }) as unknown as typeof fetch;
    const r = await fetchPhotos(
      [
        photo('type', `${U}type`),
        photo('bytes', `${U}bytes`),
        photo('mismatch', `${U}mismatch`),
        photo('gone', `${U}gone`),
      ],
      dir,
      impl,
    );
    expect(r.downloaded).toBe(0);
    expect(r.failed.sort()).toEqual(['bytes', 'gone', 'mismatch', 'type']);
    await expect(readdir(join(dir, 'photos'))).resolves.toEqual([]);
  });

  it('counts a network error as failed and keeps going', async () => {
    const jpg = await image('jpeg');
    const impl = (async (url: string) => {
      if (url.endsWith('boom')) throw new Error('network');
      return respond(jpg, 'image/jpeg');
    }) as unknown as typeof fetch;
    const r = await fetchPhotos([photo('boom', `${U}boom`), photo('ok', `${U}ok`)], dir, impl);
    expect(r).toMatchObject({ downloaded: 1, failed: ['boom'] });
  });

  it('passes a 30 second abort signal and runs at most 4 downloads at once', async () => {
    const jpg = await image('jpeg');
    let active = 0;
    let peak = 0;
    const signals: Array<AbortSignal | undefined> = [];
    const impl = (async (_url: string, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return respond(jpg, 'image/jpeg');
    }) as unknown as typeof fetch;
    const manifest = Array.from({ length: 12 }, (_, i) => photo(`p${i}`, `${U}p${i}`));
    const r = await fetchPhotos(manifest, dir, impl);
    expect(r.downloaded).toBe(12);
    expect(peak).toBe(4);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
    expect(await readFile(join(dir, 'photos', 'p0.jpg'))).toEqual(jpg);
  });

  it('follows allowed redirects, never requests a disallowed Location, caps hops', async () => {
    const jpg = await image('jpeg');
    const requested: string[] = [];
    const redirect = (to: string): Response => new Response(null, { status: 302, headers: { location: to } });
    const impl = (async (url: string, init?: RequestInit) => {
      requested.push(url);
      expect(init?.redirect).toBe('manual');
      if (url === `${U}hop`) return redirect('https://images.pexels.com/final');
      if (url === `${U}rel`) return redirect('/final2');
      if (url === `${U}bad`) return redirect('https://evil.example.com/x.jpg');
      if (url === `${U}loop`) return redirect(`${U}loop`);
      return respond(jpg, 'image/jpeg');
    }) as unknown as typeof fetch;
    const r = await fetchPhotos(
      [photo('hop', `${U}hop`), photo('rel', `${U}rel`), photo('bad', `${U}bad`), photo('loop', `${U}loop`)],
      dir,
      impl,
    );
    expect(r.downloaded).toBe(2);
    expect(r.failed.sort()).toEqual(['bad', 'loop']);
    expect(r.reasons.bad).toMatch(/not allowed/);
    expect(requested).not.toContain('https://evil.example.com/x.jpg');
  });

  it('rejects an unsafe photo id without writing anything', async () => {
    let called = 0;
    const impl = (async () => {
      called++;
      return respond(await image('jpeg'), 'image/jpeg');
    }) as unknown as typeof fetch;
    const r = await fetchPhotos([photo('../evil', `${U}a`), photo('Up', `${U}b`)], dir, impl);
    expect(called).toBe(0);
    expect(r.failed.sort()).toEqual(['../evil', 'Up']);
    await expect(readdir(join(dir, 'photos'))).resolves.toEqual([]);
  });
});

describe('fetchVideos (D3 follow-up)', () => {
  const video = (over: Partial<DemoVideo> = {}): DemoVideo => ({
    id: 'sale-loop',
    pageUrl: 'https://www.pexels.com/video/x-1/',
    author: 'A',
    authorUrl: 'https://www.pexels.com/@a/',
    licenseName: 'Pexels License',
    licenseUrl: 'https://www.pexels.com/license/',
    downloadUrl: 'https://videos.pexels.com/video-files/1/1-hd_1920_1080_25fps.mp4',
    description: 'loop',
    ...over,
  });
  const mp4 = testMp4(1920, 1080);

  it('downloads an MP4 from the allowed host once, and refuses other hosts and other files', async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response(
        url.includes('bad') ? Buffer.from('<html>') : url.includes('tall') ? testMp4(1080, 1920) : mp4,
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const first = await fetchVideos(
      [
        video(),
        video({ id: 'elsewhere', downloadUrl: 'https://example.com/v.mp4' }),
        video({ id: 'not-mp4', downloadUrl: 'https://videos.pexels.com/bad.mp4' }),
        video({ id: 'portrait', downloadUrl: 'https://videos.pexels.com/tall.mp4' }),
      ],
      dir,
      fake,
    );
    expect(first).toMatchObject({ downloaded: 1, failed: ['elsewhere', 'not-mp4', 'portrait'] });
    expect(first.reasons).toEqual({
      elsewhere: 'host not allowed',
      'not-mp4': 'not a banner video (type: an MP4, 16:9, at least 1280 × 720)',
      portrait: 'not a banner video (ratio: an MP4, 16:9, at least 1280 × 720)',
    });
    expect(await readdir(join(dir, 'videos'))).toEqual(['sale-loop.mp4']);
    const again = await fetchVideos([video()], dir, fake);
    expect(again).toMatchObject({ downloaded: 0, skipped: 1 });
    expect(calls.filter((u) => u.includes('1-hd'))).toHaveLength(1);
  });
});
