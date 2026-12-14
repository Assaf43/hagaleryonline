import { parseArgs } from 'node:util';

/**
 * The options of the admin CLI commands other than `demo-catalog` (which parses its own). Strict: an unknown option or
 * a stray word (e.g. `seal-order-tokens now`) throws, so a typo never runs a command with fewer arguments than meant.
 */
export function parseAdminArgs(args: string[]) {
  return parseArgs({
    args,
    options: { email: { type: 'string' }, name: { type: 'string' }, 'dry-run': { type: 'boolean' } },
  }).values;
}
