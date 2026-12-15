import { readdirSync } from 'node:fs';

const PRELOADED = /^assistant-hebrew-(400|700)-normal-[A-Za-z0-9]+\.woff2$/;

/**
 * The fonts worth a preload (Task 7): Hebrew 400 (body) and 700 (headings), the two weights of the first paint.
 * The build hashes the names, so they are picked from the built `static-media` folder.
 */
export function fontPreloads(files: readonly string[]): string[] {
  return files
    .filter((f) => PRELOADED.test(f))
    .sort()
    .map((f) => `/static-media/${f}`);
}

/** Reads the built folder once; empty (no preload) when it is not there, e.g. under the dev server. */
export function readFontPreloads(browserDir: string): string[] {
  try {
    return fontPreloads(readdirSync(`${browserDir}/static-media`));
  } catch {
    return [];
  }
}

export function addFontPreloads(doc: Document, hrefs: readonly string[]): void {
  for (const href of hrefs) {
    const link = doc.createElement('link');
    // Attributes, not properties: the server DOM (Domino) does not reflect every link property.
    link.setAttribute('rel', 'preload');
    link.setAttribute('as', 'font');
    link.setAttribute('type', 'font/woff2');
    link.setAttribute('href', href);
    link.setAttribute('crossorigin', '');
    doc.head.appendChild(link);
  }
}
