#!/usr/bin/env node
// Makes the NESTO favicon (design round D5, owner request 2026-12-16): a black "N" from Assistant 700 on a white
// square, written to apps/storefront/public and apps/admin/public as favicon.svg, favicon.ico (16 / 32 / 48 px PNG
// entries) and apple-touch-icon.png (180 px).
//
// Run it by hand only when the mark changes:  node scripts/favicon/make-favicon.mjs
// The committed outputs are the source of truth; no build or CI step runs this script (scripts/favicon.spec.mjs
// checks the files themselves).
//
// The glyph outline comes from opentype.js 2.0.2 (exact version), installed for this run into a temp folder from the
// npm cache — it is not a dependency of the repo. The font is the self-hosted @fontsource/assistant file
// (assistant-latin-700-normal.woff; opentype.js reads WOFF, not WOFF2). PNGs are rendered with sharp (root
// devDependency).
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const OPENTYPE = 'opentype.js@2.0.2';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FONT = join(root, 'node_modules/@fontsource/assistant/files/assistant-latin-700-normal.woff');
const INK = '#111111'; // --gray-950, the brand's text colour (BRAND.md §3)
const VIEW = 64; // SVG view box
const PAD = 0.12; // white around the letter, share of the side
const ICO_SIZES = [16, 32, 48];
const TOUCH_SIZE = 180;
const APPS = ['storefront', 'admin'];

async function loadOpentype() {
  const dir = mkdtempSync(join(tmpdir(), 'nesto-favicon-'));
  execSync(`npm install --no-save --no-audit --no-fund --prefix "${dir}" ${OPENTYPE}`, { stdio: 'inherit' });
  const mod = await import(pathToFileURL(join(dir, 'node_modules/opentype.js/dist/opentype.mjs')).href);
  return { opentype: mod.default ?? mod, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The "N" as one SVG path, scaled so its taller side fills the square minus the padding, and centred. */
function glyphPath(opentype) {
  const buf = readFileSync(FONT);
  const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const probe = font.getPath('N', 0, 0, 1000).getBoundingBox();
  const inner = VIEW * (1 - 2 * PAD);
  const scale = inner / Math.max(probe.x2 - probe.x1, probe.y2 - probe.y1);
  const w = (probe.x2 - probe.x1) * scale;
  const h = (probe.y2 - probe.y1) * scale;
  const x = (VIEW - w) / 2 - probe.x1 * scale;
  const y = (VIEW - h) / 2 - probe.y1 * scale;
  const d = font.getPath('N', x, y, 1000 * scale).toPathData(2);
  return d.endsWith('Z') ? d : `${d}Z`;
}

function svgOf(d) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}">` +
    `<rect width="${VIEW}" height="${VIEW}" fill="#ffffff"/>` +
    `<path fill="${INK}" d="${d}"/>` +
    `</svg>\n`
  );
}

async function png(svg, size) {
  return sharp(Buffer.from(svg), { density: (72 * size * 4) / VIEW })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** An ICO file whose entries are PNG images (supported by every current browser and Windows since Vista). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    header[at] = size >= 256 ? 0 : size;
    header[at + 1] = size >= 256 ? 0 : size;
    header[at + 2] = 0; // no palette
    header[at + 3] = 0;
    header.writeUInt16LE(1, at + 4); // colour planes
    header.writeUInt16LE(32, at + 6); // bits per pixel
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

const { opentype, cleanup } = await loadOpentype();
try {
  const svg = svgOf(glyphPath(opentype));
  const icoFile = ico(await Promise.all(ICO_SIZES.map(async (size) => ({ size, data: await png(svg, size) }))));
  const touch = await png(svg, TOUCH_SIZE);
  for (const app of APPS) {
    const dir = join(root, 'apps', app, 'public');
    writeFileSync(join(dir, 'favicon.svg'), svg);
    writeFileSync(join(dir, 'favicon.ico'), icoFile);
    writeFileSync(join(dir, 'apple-touch-icon.png'), touch);
    console.log(`wrote apps/${app}/public/{favicon.svg,favicon.ico,apple-touch-icon.png}`);
  }
} finally {
  cleanup();
}
