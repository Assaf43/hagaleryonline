// A fresh invite link for the a11y Super Admin (a11y-ci@example.test): `create-super-admin` on a new database,
// `replace-super-admin` (same e-mail = re-onboard, decision 111) once it exists. Refuses any DATABASE_URL whose
// database name does not end in _a11y. Needs the API build (apps/api/dist/cli.js).
//
//   DATABASE_URL=postgresql://…/hagalery_a11y ADMIN_URL=http://localhost:4401 node e2e/stack/admin-invite.mjs
//
// Used by the global setup when A11Y_ADMIN_INVITE is not set. As a script it prints the link (a test credential of
// the a11y database only).
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkA11yDatabaseUrl } from '../support/target.mjs';

export const A11Y_ADMIN_EMAIL = 'a11y-ci@example.test';
const apiDir = join(import.meta.dirname, '../../apps/api');

/**
 * @param {{ databaseUrl: string | undefined; adminUrl: string }} options
 * @returns {string} the invite link
 */
export function adminInvite({ databaseUrl, adminUrl }) {
  const problem = checkA11yDatabaseUrl(databaseUrl);
  if (problem) throw new Error(`admin-invite: ${problem}`);
  for (const command of ['create-super-admin', 'replace-super-admin']) {
    const run = spawnSync(
      process.execPath,
      ['dist/cli.js', command, '--email', A11Y_ADMIN_EMAIL, '--name', 'A11y CI'],
      {
        cwd: apiDir,
        env: { ...process.env, DATABASE_URL: databaseUrl, ADMIN_URL: adminUrl },
        encoding: 'utf8',
        windowsHide: true,
      },
    );
    const link = /https?:\/\/\S+\/invite\/[\w-]+/.exec(run.stdout ?? '')?.[0];
    if (run.status === 0 && link) return link;
  }
  throw new Error('admin-invite: the CLI printed no invite link (is apps/api built? npm run build)');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(
      adminInvite({
        databaseUrl: process.env.DATABASE_URL,
        adminUrl: process.env.ADMIN_URL || 'http://localhost:4401',
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
