import type { ImageRef, ProductDetail, VariantDetail } from '@hg/models';

/**
 * Photos shown for a variant: its colour's photos first, then the product's own, without repeats. A clean photo (the
 * product alone on a light background, decision 121) leads: the colour's first clean photo, else the product's (D3), so a
 * multi-colour product never opens on a room photo.
 */
export function galleryImages(product: ProductDetail, variant: VariantDetail): ImageRef[] {
  const seen = new Set<string>();
  const out: ImageRef[] = [];
  for (const img of [...variant.images, ...product.images]) {
    if (seen.has(img.url)) continue;
    seen.add(img.url);
    out.push(img);
  }
  const clean = variant.images.find((i) => i.clean) ?? product.images.find((i) => i.clean);
  if (!clean) return out;
  return [clean, ...out.filter((i) => i.url !== clean.url)];
}
