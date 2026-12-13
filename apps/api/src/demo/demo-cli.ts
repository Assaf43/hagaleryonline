import { demoSourceDir } from './demo-guard.js';
import { fetchPhotos } from './fetch.js';
import { loadManifest } from './manifest.js';
import { DEMO_SUBCOMMANDS, type DemoFlags, type DemoSubcommand } from './demo-types.js';

export const DEMO_USAGE =
  'Usage: demo-catalog <preview|fetch|load|status|remove> [--replace] [--delete-demo-orders]\n' +
  '  preview  write a local preview page of the photo manifest (nothing is downloaded)\n' +
  '  fetch    download the manifest photos into DEMO_SOURCE_DIR\n' +
  '  load     add the demo catalog (refuses if present; --replace removes it first)\n' +
  '  status   print what is loaded\n' +
  '  remove   delete exactly what the demo added (--delete-demo-orders also deletes orders that used it)';

export function isDemoSubcommand(value: string | undefined): value is DemoSubcommand {
  return (DEMO_SUBCOMMANDS as readonly string[]).includes(value ?? '');
}

/**
 * Runs one subcommand and returns the exit code. The caller has already checked `assertDemoAllowed`. The subcommands
 * are filled in by later tasks; until then each prints "not implemented" and returns 1.
 */
export async function runDemoCli(sub: DemoSubcommand, flags: DemoFlags): Promise<number> {
  void flags;
  if (sub === 'fetch') return runFetch();
  console.error(`demo-catalog ${sub}: not implemented`);
  return 1;
}

async function runFetch(): Promise<number> {
  const manifest = loadManifest();
  const dir = demoSourceDir(process.env);
  const r = await fetchPhotos(manifest, dir);
  console.log(
    `demo-catalog fetch: ${r.downloaded} downloaded (${(r.bytes / 1_048_576).toFixed(1)} MB), ${r.skipped} already there, ${r.failed.length} failed -> ${dir}`,
  );
  if (r.failed.length > 0) {
    for (const id of r.failed) console.error(`  ${id}: ${r.reasons[id]}`);
    return 1;
  }
  return 0;
}
