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
  console.error(`demo-catalog ${sub}: not implemented`);
  return 1;
}
