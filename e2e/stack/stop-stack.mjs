// Stops exactly the processes start-stack.mjs started (PIDs from e2e/.stack/pids.json) and removes its temp media
// folder. Never touches any other process.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const pidsFile = join(import.meta.dirname, '../.stack/pids.json');
if (!existsSync(pidsFile)) {
  console.log('stop-stack: nothing to stop (no e2e/.stack/pids.json)');
  process.exit(0);
}
const { mediaDir, ...pids } = JSON.parse(readFileSync(pidsFile, 'utf8'));
for (const [name, pid] of Object.entries(pids)) {
  try {
    process.kill(pid);
    console.log(`stop-stack: stopped ${name} (pid ${pid})`);
  } catch {
    console.log(`stop-stack: ${name} (pid ${pid}) was not running`);
  }
}
if (typeof mediaDir === 'string' && mediaDir.includes('nesto-a11y-media-')) {
  rmSync(mediaDir, { recursive: true, force: true });
}
rmSync(pidsFile);
