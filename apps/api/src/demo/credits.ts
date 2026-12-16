/**
 * Credits file and local preview page of the demo photo manifest (decision 114, spec §5). Pure functions of the
 * manifest: `CREDITS.md` is committed (a test keeps it equal to `renderCredits`), `preview.html` is written by
 * `demo-catalog preview` and hot-links small thumbnails from the source site; nothing is downloaded.
 */
import { PRODUCTS, ROOMS } from '../seed/seed-data.js';
import { DEMO } from './data/index.js';
import type { DemoCleanSource, DemoPhoto, DemoPhotoTarget, DemoVideo } from './demo-types.js';

/** Rough size of one downloaded photo, MB (2000 px JPEG / 2400 px banner JPEG), used for the estimate only. */
export const ESTIMATED_MB = { product: 0.45, banner: 0.7 } as const;

export function targetLabel(target: DemoPhotoTarget): string {
  if (target.kind === 'product')
    return target.color ? `product ${target.slug} (${target.color})` : `product ${target.slug}`;
  return `${target.kind} ${target.key} (${target.variant})`;
}

/** The photo credits, then the banner video credits (D3 follow-up). */
export function renderCredits(manifest: DemoPhoto[], videos: readonly DemoVideo[] = DEMO.videos): string {
  const lines = [
    '# Demo catalog photo credits',
    '',
    'Photos for the NESTO demo catalog (decision 114). Generated from `data/photos.json` by `renderCredits`; do not edit by hand.',
    '',
  ];
  for (const p of manifest)
    lines.push(
      `- ${targetLabel(p.target)}: photo by [${p.author}](${p.authorUrl}) on [${p.source === 'unsplash' ? 'Unsplash' : 'Pexels'}](${p.pageUrl}), [${p.licenseName}](${p.licenseUrl})`,
    );
  if (videos.length > 0) lines.push('', '## Banner videos', '');
  for (const v of videos)
    lines.push(
      `- video ${v.id}: video by [${v.author}](${v.authorUrl}) on [Pexels](${v.pageUrl}), [${v.licenseName}](${v.licenseUrl})`,
    );
  return lines.join('\n') + '\n';
}

export function estimateMb(manifest: DemoPhoto[]): number {
  return manifest.reduce(
    (sum, p) => sum + (p.target.kind === 'product' ? ESTIMATED_MB.product : ESTIMATED_MB.banner),
    0,
  );
}

/** Products with exactly one photo in the manifest. */
export function singlePhotoProducts(manifest: DemoPhoto[]): string[] {
  const counts = new Map<string, number>();
  for (const p of manifest)
    if (p.target.kind === 'product') counts.set(p.target.slug, (counts.get(p.target.slug) ?? 0) + 1);
  return [...counts]
    .filter(([, n]) => n === 1)
    .map(([slug]) => slug)
    .sort();
}

/** How many clean photos came from each source kind (D2: reported to the owner and in the PR). */
export function cleanSourceCounts(manifest: DemoPhoto[]): Record<DemoCleanSource, number> {
  const counts: Record<DemoCleanSource, number> = { packshot: 0, 'plain-background': 0, 'tight-crop': 0 };
  for (const p of manifest) if (p.role === 'clean' && p.cleanSource) counts[p.cleanSource]++;
  return counts;
}

/**
 * The source photo behind a download address: the photo id on the source site (Unsplash `photo-…` path, Pexels
 * `/photos/<id>/`), so two crops of one photo count as the same photo.
 */
export function sourcePhotoKey(p: Pick<DemoPhoto, 'source' | 'downloadUrl'>): string {
  const path = new URL(p.downloadUrl).pathname;
  const pexels = /^\/photos\/(\d+)\//.exec(path);
  return `${p.source}:${pexels ? pexels[1] : path.replace(/^\//, '')}`;
}

/** Source photos used by more than one product (D2: no photo is reused across products), with the product slugs. */
export function photosSharedAcrossProducts(manifest: DemoPhoto[]): string[] {
  const owners = new Map<string, Set<string>>();
  for (const p of manifest) {
    if (p.target.kind !== 'product') continue;
    for (const key of [sourcePhotoKey(p), `page:${p.pageUrl}`]) {
      const set = owners.get(key) ?? new Set<string>();
      set.add(p.target.slug);
      owners.set(key, set);
    }
  }
  return [...owners]
    .filter(([, slugs]) => slugs.size > 1)
    .map(([key, slugs]) => `${key}: ${[...slugs].sort().join(', ')}`)
    .sort();
}

const CLEAN_SOURCE_HE: Record<DemoCleanSource, string> = {
  packshot: 'צילום מוצר אמיתי',
  'plain-background': 'רקע בהיר, חיתוך ריבועי',
  'tight-crop': 'חיתוך הדוק מתמונת חדר',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Thumbnail address: the source's own resizing parameter, hot-linked. */
function thumb(p: DemoPhoto): string {
  const url = new URL(p.downloadUrl);
  url.searchParams.set('w', '400');
  // A padded photo keeps its shape (the page shows it whole on a square); everything else is the final square crop.
  if (p.squareFit === 'pad') url.searchParams.delete('h');
  else url.searchParams.set('h', '400');
  return url.toString();
}

/** Display order inside a product: its `photos` list (the clean photo first). */
function photoOrder(): Map<string, number> {
  const order = new Map<string, number>();
  for (const p of DEMO.products) p.photos.forEach((id, i) => order.set(id, i));
  for (const ids of Object.values(DEMO.seedPhotos)) ids.forEach((id, i) => order.set(id, i));
  return order;
}

export function renderPreview(manifest: DemoPhoto[]): string {
  const roomName = new Map<string, string>([...ROOMS, ...DEMO.rooms].map((r) => [r.slug, r.nameHe]));
  const productInfo = new Map<string, { nameHe: string; room: string }>();
  for (const p of PRODUCTS) productInfo.set(p.slug, { nameHe: p.nameHe, room: 'living-room' });
  for (const p of DEMO.products)
    productInfo.set(p.slug, {
      nameHe: p.nameHe,
      room: p.rooms.find((r) => DEMO.rooms.some((d) => d.slug === r)) ?? p.rooms[0],
    });
  const categoryOf = new Map<string, string>([...PRODUCTS, ...DEMO.products].map((p) => [p.slug, p.category]));

  // room -> category -> product slug -> photos; content photos under a separate group.
  const tree = new Map<string, Map<string, Map<string, DemoPhoto[]>>>();
  const content: DemoPhoto[] = [];
  for (const p of manifest) {
    if (p.target.kind !== 'product') {
      content.push(p);
      continue;
    }
    const info = productInfo.get(p.target.slug);
    const room = info?.room ?? 'unknown';
    const category = categoryOf.get(p.target.slug) ?? 'unknown';
    const byCategory = tree.get(room) ?? new Map();
    const byProduct = byCategory.get(category) ?? new Map();
    byProduct.set(p.target.slug, [...(byProduct.get(p.target.slug) ?? []), p]);
    byCategory.set(category, byProduct);
    tree.set(room, byCategory);
  }

  const order = photoOrder();
  const slot = (p: DemoPhoto) => {
    if (p.role === 'clean')
      return `<span class="tag clean">משבצת 1 · תמונת הכרטיס · ${esc(p.cleanSource ? CLEAN_SOURCE_HE[p.cleanSource] : '')}</span>`;
    if (p.role === 'room')
      return order.get(p.id) === 1
        ? '<span class="tag room">משבצת 2 · תמונת חדר (ריחוף)</span>'
        : '<span class="tag">תמונת חדר נוספת</span>';
    return '';
  };
  const card = (p: DemoPhoto) =>
    `<figure><img loading="lazy" class="${p.squareFit === 'pad' ? 'pad' : ''}" src="${esc(thumb(p))}" alt="${esc(p.description ?? p.id)}"><figcaption>` +
    `${slot(p)}<b>${esc(p.id)}</b><br>${esc(p.description ?? '')}<br>${p.width}×${p.height}<br>` +
    `<a href="${esc(p.authorUrl)}">${esc(p.author)}</a> · <a href="${esc(p.pageUrl)}">page</a> · <a href="${esc(p.licenseUrl)}">${esc(p.licenseName)}</a>` +
    `</figcaption></figure>`;

  const sections: string[] = [];
  for (const [room, byCategory] of tree) {
    sections.push(`<h2>${esc(roomName.get(room) ?? room)}</h2>`);
    for (const [category, byProduct] of byCategory) {
      sections.push(`<h3>${esc(category)}</h3>`);
      for (const [slug, unsorted] of byProduct) {
        const photos = [...unsorted].sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
        sections.push(
          `<h4>${esc(productInfo.get(slug)?.nameHe ?? slug)} <small dir="ltr">${esc(slug)}</small></h4><div class="row">${photos.map(card).join('')}</div>`,
        );
      }
    }
  }
  const cleanGrid = manifest
    .filter((p): p is DemoPhoto & { target: { kind: 'product'; slug: string } } => p.role === 'clean')
    .map(
      (p) =>
        `<figure class="mini"><img loading="lazy" class="${p.squareFit === 'pad' ? 'pad' : ''}" src="${esc(thumb(p))}" alt="${esc(p.id)}">` +
        `<figcaption>${esc(productInfo.get(p.target.slug)?.nameHe ?? p.target.slug)}</figcaption></figure>`,
    )
    .join('');
  sections.unshift(`<h2>כל תמונות הכרטיס (משבצת 1)</h2><div class="row">${cleanGrid}</div>`);
  sections.push(`<h2>באנרים ועמוד נחיתה</h2><div class="row">${content.map(card).join('')}</div>`);

  const sources = [...new Set(manifest.map((p) => p.source))].join(', ');
  const single = singlePhotoProducts(manifest);
  const mb = estimateMb(manifest);
  const counts = cleanSourceCounts(manifest);
  const cleanTotal = counts.packshot + counts['plain-background'] + counts['tight-crop'];
  const sources_ = new Map<string, number>();
  for (const p of manifest) if (p.role === 'clean') sources_.set(p.source, (sources_.get(p.source) ?? 0) + 1);
  return `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><title>Demo catalog photo preview</title>
<style>body{font-family:sans-serif;margin:24px;color:#222}header{background:#f3f3f3;padding:12px 16px;border-radius:8px}
.row{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;width:200px;font-size:12px}img{width:200px;height:200px;object-fit:cover;background:#ddd}img.pad{object-fit:contain;background:#eee;outline:2px solid #bbb}
figure.mini{width:150px}figure.mini img{width:150px;height:150px}
.tag{display:inline-block;padding:1px 6px;margin-bottom:4px;border-radius:4px;background:#eee}.tag.clean{background:#222;color:#fff}.tag.room{background:#cfd8dc}
h2{border-bottom:1px solid #ccc;margin-top:32px}h3{margin:16px 0 4px;color:#555}h4{margin:12px 0 4px}small{color:#888}</style></head><body>
<header><h1>Demo catalog photos: preview</h1>
<p><b>תמונות נקיות (משבצת 1, תמונת הכרטיס): ${cleanTotal}</b> ·
${CLEAN_SOURCE_HE.packshot}: <b>${counts.packshot}</b> ·
${CLEAN_SOURCE_HE['plain-background']}: <b>${counts['plain-background']}</b> ·
${CLEAN_SOURCE_HE['tight-crop']}: <b>${counts['tight-crop']}</b> ·
מקור: <span dir="ltr">${[...sources_].map(([s, n]) => `${esc(s)} ${n}`).join(', ')}</span></p>
<p>תמונה עם מסגרת אפורה = תמונה שתורחב לריבוע (בלי חיתוך) ברקע בצבע הקיר שלה.</p>
<p>Photos: <b>${manifest.length}</b> · Sources: <b>${esc(sources)}</b> · Estimated download: <b>~${mb.toFixed(0)} MB</b>
(assumption: ~${ESTIMATED_MB.product} MB per 2000 px product photo, ~${ESTIMATED_MB.banner} MB per 2400 px banner photo)</p>
<p>Folder: <code dir="ltr">storage/demo-source/</code> (git-ignored). Thumbnails below are hot-linked from the source; nothing is downloaded.</p>
<p>Products with a single photo (${single.length}): <span dir="ltr">${single.map(esc).join(', ') || 'none'}</span></p></header>
${sections.join('\n')}
</body></html>
`;
}
