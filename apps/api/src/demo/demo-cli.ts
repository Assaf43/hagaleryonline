import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { StorageProvider } from '../media/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertDemoAllowed, demoSourceDir } from './demo-guard.js';
import { DEMO } from './data/index.js';
import { fetchPhotos, fetchVideos } from './fetch.js';
import { runLoad } from './load-catalog.js';
import { loadManifest } from './manifest.js';
import { renderPreview } from './credits.js';
import { runRemove } from './remove.js';
import { runStatus } from './status.js';
import { DEMO_SUBCOMMANDS, type DemoFlags, type DemoSubcommand } from './demo-types.js';

export const DEMO_USAGE =
  'Usage: demo-catalog <preview|fetch|load|status|remove> [--replace] [--delete-demo-orders]\n' +
  '  preview  write a local preview page of the photo manifest (nothing is downloaded)\n' +
  '  fetch    download the manifest photos and the banner videos into DEMO_SOURCE_DIR\n' +
  '  load     add the demo catalog (refuses if present; --replace removes it first, add --delete-demo-orders to\n' +
  '           also delete the orders that used it)\n' +
  '  status   print what is loaded\n' +
  '  remove   delete exactly what the demo added (--delete-demo-orders also deletes orders that used it)';

export function isDemoSubcommand(value: string | undefined): value is DemoSubcommand {
  return (DEMO_SUBCOMMANDS as readonly string[]).includes(value ?? '');
}

/** Flags each subcommand accepts; anything else is a usage error. */
const ALLOWED_FLAGS: Record<DemoSubcommand, readonly (keyof DemoFlags)[]> = {
  preview: [],
  fetch: [],
  load: ['replace', 'deleteDemoOrders'],
  status: [],
  remove: ['deleteDemoOrders'],
};

/** The subcommand and its flags, or null for a usage error (unknown subcommand, unknown or misplaced flag). */
export function parseDemoArgs(args: readonly string[]): { sub: DemoSubcommand; flags: DemoFlags } | null {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: { replace: { type: 'boolean' }, 'delete-demo-orders': { type: 'boolean' } },
    });
  } catch {
    return null;
  }
  const [sub, ...extra] = parsed.positionals;
  if (!isDemoSubcommand(sub) || extra.length > 0) return null;
  const flags: DemoFlags = {
    replace: parsed.values.replace === true,
    deleteDemoOrders: parsed.values['delete-demo-orders'] === true,
  };
  const given = (Object.keys(flags) as (keyof DemoFlags)[]).filter((k) => flags[k]);
  if (given.some((k) => !ALLOWED_FLAGS[sub].includes(k))) return null;
  if (sub === 'load' && flags.deleteDemoOrders && !flags.replace) return null;
  return { sub, flags };
}

/**
 * `demo-catalog …` from `cli.ts`: the production guard first (before anything is parsed or any application context
 * exists, decision 114), then the arguments (strict: a usage error is exit 2), then the subcommand.
 */
export async function demoMain(args: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  try {
    assertDemoAllowed(env);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return 1;
  }
  const parsed = parseDemoArgs(args);
  if (!parsed) {
    console.error(DEMO_USAGE);
    return 2;
  }
  try {
    return await runDemoCli(parsed.sub, parsed.flags);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return 1;
  }
}

/** Runs one subcommand and returns the exit code. The caller has already checked `assertDemoAllowed`. */
export async function runDemoCli(sub: DemoSubcommand, flags: DemoFlags): Promise<number> {
  if (sub === 'preview') return runPreview();
  if (sub === 'fetch') return runFetch();
  if (sub === 'load') return runLoadCli(flags);
  return withDatabase((ctx) => (sub === 'status' ? runStatus(ctx) : runRemove(ctx, flags)));
}

/** `status` and `remove`: the database, the configured storage and `DEMO_SOURCE_DIR`; no manifest needed. */
async function withDatabase(
  run: (ctx: { prisma: PrismaService; storage: StorageProvider; sourceDir: string }) => Promise<number>,
): Promise<number> {
  process.env.OUTBOX_WORKER = 'off';
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    return await run({
      prisma: app.get(PrismaService),
      storage: app.get(StorageProvider),
      sourceDir: demoSourceDir(process.env),
    });
  } finally {
    await app.close();
  }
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
  const v = await fetchVideos(DEMO.videos, dir);
  console.log(
    `demo-catalog fetch: videos ${v.downloaded} downloaded (${(v.bytes / 1_048_576).toFixed(1)} MB), ${v.skipped} already there, ${v.failed.length} failed`,
  );
  const failed = [
    ...r.failed.map((id) => `${id}: ${r.reasons[id]}`),
    ...v.failed.map((id) => `${id}: ${v.reasons[id]}`),
  ];
  if (failed.length > 0) {
    for (const line of failed) console.error(`  ${line}`);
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
