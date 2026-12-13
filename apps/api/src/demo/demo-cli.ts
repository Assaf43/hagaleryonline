import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { StorageProvider } from '../media/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { demoSourceDir } from './demo-guard.js';
import { fetchPhotos } from './fetch.js';
import { runLoad } from './load-catalog.js';
import { loadManifest } from './manifest.js';
import { renderPreview } from './credits.js';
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
  if (sub === 'preview') return runPreview();
  if (sub === 'fetch') return runFetch();
  if (sub === 'load') return runLoadCli(flags);
  console.error(`demo-catalog ${sub}: not implemented`);
  return 1;
}

/** Writes the preview page into the source folder (nothing is downloaded, no database). */
function runPreview(): number {
  const dir = demoSourceDir(process.env);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'preview.html');
  writeFileSync(file, renderPreview(loadManifest()));
  console.log(`demo-catalog preview: ${file}`);
  return 0;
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

/**
 * `load` with the real pieces: the application context (database, configured storage — local disk or S3), the
 * manifest and `DEMO_SOURCE_DIR`. The manifest and the photo files are checked before anything is written.
 */
async function runLoadCli(flags: DemoFlags): Promise<number> {
  let manifest;
  try {
    manifest = loadManifest();
  } catch (e) {
    console.error(`demo-catalog load: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  // The CLI never runs outbox jobs: that is the API's worker (as in cli.ts).
  process.env.OUTBOX_WORKER = 'off';
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    return await runLoad(
      {
        prisma: app.get(PrismaService),
        storage: app.get(StorageProvider),
        manifest,
        sourceDir: demoSourceDir(process.env),
        now: new Date(),
      },
      flags,
    );
  } finally {
    await app.close();
  }
}
