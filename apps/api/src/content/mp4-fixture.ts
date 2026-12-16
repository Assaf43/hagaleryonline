/**
 * Tests only: a minimal MP4 (`ftyp` + `moov` → `trak` → `tkhd`) with the given track size, optionally rotated 90° in
 * the track matrix (as phones store portrait videos). Enough for `isMp4` / `mp4Size`; no browser can play it.
 */
export function testMp4(
  width: number,
  height: number,
  opts: { rotate?: boolean; version?: 0 | 1 } = {},
): Buffer<ArrayBuffer> {
  const version = opts.version ?? 0;
  const times = Buffer.alloc(version === 1 ? 32 : 20);
  const matrix = Buffer.alloc(36);
  const one = 0x10000;
  if (opts.rotate) {
    matrix.writeInt32BE(0, 0);
    matrix.writeInt32BE(one, 4);
    matrix.writeInt32BE(-one, 12);
    matrix.writeInt32BE(0, 16);
  } else {
    matrix.writeInt32BE(one, 0);
    matrix.writeInt32BE(one, 16);
  }
  matrix.writeInt32BE(0x40000000, 32);
  const size = Buffer.alloc(8);
  size.writeUInt32BE(width * one, 0);
  size.writeUInt32BE(height * one, 4);
  const tkhd = box('tkhd', Buffer.from([version, 0, 0, 3]), times, Buffer.alloc(16), matrix, size);
  const ftyp = box('ftyp', Buffer.from('isom', 'latin1'), Buffer.alloc(4), Buffer.from('isomavc1', 'latin1'));
  return Buffer.concat([
    ftyp,
    box('moov', box('mvhd', Buffer.alloc(100)), box('trak', tkhd)),
    box('mdat', Buffer.alloc(2048, 1)),
  ]);
}

function box(type: string, ...parts: Buffer[]): Buffer<ArrayBuffer> {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
}
