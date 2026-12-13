import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoPhoto } from './demo-types.js';

/**
 * The photo manifest (`data/photos.json`, next to this file; the build copies it to `dist`, see `nest-cli.json`).
 * Throws a clear error when the file is missing or is not a list.
 */
export function loadManifest(): DemoPhoto[] {
  const file = join(import.meta.dirname, 'data', 'photos.json');
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`Demo photo manifest not found: ${file}`);
  }
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error(`Demo photo manifest is not a list: ${file}`);
  return parsed as DemoPhoto[];
}
