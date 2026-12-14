// Lighthouse baseline on staging: home, category, product, landing, N runs each (mobile, simulated throttling).
//   STAGING_AUTH_FILE=<curl config> node e2e/perf/lighthouse.mjs --base https://staging... --out <dir> [--runs 5]
// Lighthouse comes from `npx --yes lighthouse@13.8.0` (npm cache only, not a repo dependency). The Basic header goes
// to Lighthouse through a temp file that is deleted in `finally`; it is stripped from every saved LHR, and the out
// folder is searched for the header and the password at the end (a hit deletes the JSONs and exits 1).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readHttpCredentials } from '../support/auth-file.mjs';
import { foreignOrigins, summarize, toMarkdown } from './summary.mjs';
import { runExtras } from './extras.mjs';

const LIGHTHOUSE = 'lighthouse@13.8.0';
// Known third parties are blocked so the extra headers (the staging password) cannot reach them: Cloudflare injects an
// analytics beacon. This changes what is measured slightly (one script less).
const BLOCKED_URL_PATTERNS = ['*cloudflareinsights.com*'];

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

async function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  // a system Chrome is found by Lighthouse itself; the Playwright Chromium is the fallback
  const { chromium } = await import('@playwright/test');
  const path = chromium.executablePath();
  return existsSync(path) ? path : undefined;
}

// Windows cannot spawn npx.cmd without a shell, and a shell splits the --chrome-flags value: run npm's own script.
const npx =
  process.platform === 'win32'
    ? {
        command: process.execPath,
        prefix: [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js')],
      }
    : { command: 'npx', prefix: [] };

export async function discoverPages(base, headers) {
  const get = async (path) => {
    const res = await fetch(base + path, { headers });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res;
  };
  const categories = await (await get('/api/categories')).json();
  const list = await (await get('/api/products?pageSize=1')).json();
  const sitemap = await (await get('/sitemap.xml')).text();
  const landing = /\/collection\/([^<\s/]+)/.exec(sitemap);
  return {
    total: list.total,
    pages: {
      home: '/',
      category: `/category/${categories[0].slug}`,
      product: `/product/${list.items[0].slug}`,
      ...(landing ? { landing: `/collection/${landing[1]}` } : {}),
    },
  };
}

async function main() {
  const base = arg('base');
  const out = arg('out');
  const runs = Number(arg('runs', '5'));
  if (!base || !out) throw new Error('usage: --base <url> --out <dir> [--runs 5]');
  if (!process.env.STAGING_AUTH_FILE) throw new Error('STAGING_AUTH_FILE is not set');
  const { username, password } = readHttpCredentials(process.env.STAGING_AUTH_FILE);
  if (!password) throw new Error('auth file: empty password');
  mkdirSync(out, { recursive: true });
  const basic = Buffer.from(`${username}:${password}`).toString('base64');
  const headers = { Authorization: `Basic ${basic}` };
  const { pages, total } = await discoverPages(base, headers);
  const chrome = await chromePath();
  const tmp = mkdtempSync(join(tmpdir(), 'lh-'));
  const headerFile = join(tmp, 'headers.json');
  const summaries = {};
  const written = [];
  const write = (name, content) => {
    writeFileSync(join(out, name), content);
    written.push(name);
  };
  const cleanTmp = () => rmSync(tmp, { recursive: true, force: true });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      cleanTmp();
      process.exit(130);
    });
  }
  try {
    try {
      writeFileSync(headerFile, JSON.stringify(headers), { mode: 0o600 });
      for (const [name, path] of Object.entries(pages)) {
        const lhrs = [];
        for (let n = 1; n <= runs; n++) {
          const raw = join(tmp, `${name}-${n}.json`);
          const args = [
            '--yes',
            LIGHTHOUSE,
            base + path,
            '--output=json',
            `--output-path=${raw}`,
            '--form-factor=mobile',
            '--throttling-method=simulate',
            '--only-categories=performance',
            `--extra-headers=${headerFile}`,
            '--chrome-flags=--headless=new --no-sandbox',
            ...BLOCKED_URL_PATTERNS.map((p) => `--blocked-url-patterns=${p}`),
            '--quiet',
          ];
          const res = spawnSync(npx.command, [...npx.prefix, ...args], {
            shell: false,
            env: { ...process.env, ...(chrome ? { CHROME_PATH: chrome } : {}) },
            encoding: 'utf8',
            timeout: 240_000,
          });
          if (res.status !== 0 || !existsSync(raw))
            throw new Error(
              `lighthouse failed for ${name} run ${n} (exit ${res.status}): ${String(res.stderr || res.error || '')
                .replaceAll(basic, '[header]')
                .replaceAll(password, '[password]')
                .slice(0, 700)}`,
            );
          const lhr = JSON.parse(readFileSync(raw, 'utf8'));
          if (lhr.configSettings) delete lhr.configSettings.extraHeaders;
          lhr.requestedUrl = `${base}${path}`;
          write(`${name}-${n}.json`, JSON.stringify(lhr));
          lhrs.push(lhr);
          const foreign = foreignOrigins(lhr, base);
          if (foreign.length)
            throw new Error(
              `${name} run ${n} requested other origins (${foreign.join(', ')}): the staging header may have reached them; add them to BLOCKED_URL_PATTERNS`,
            );
          const lcp = lhr.audits['largest-contentful-paint']?.numericValue;
          console.log(`${name} run ${n}/${runs}: LCP ${lcp === undefined ? 'n/a' : Math.round(lcp) + ' ms'}`);
        }
        summaries[name] = summarize(lhrs);
      }
    } finally {
      cleanTmp();
    }

    let md = `# Lighthouse baseline\n\n${base}, mobile, simulated throttling, median of ${runs} runs, ${new Date().toISOString().slice(0, 10)}.\n\n`;
    md += toMarkdown(summaries);
    md += `\nBlocked during the runs (third parties that would receive the staging header): ${BLOCKED_URL_PATTERNS.join(', ')}. This slightly changes what is measured.\n`;
    if (!pages.landing) md += '\nlanding: none published on staging\n';
    md += `\nCatalog: ${total} products on staging.\n`;
    write('summary.json', JSON.stringify(summaries, null, 2));
    try {
      md += '\n' + (await runExtras(base, headers, pages));
    } catch (err) {
      // the Lighthouse numbers are still worth keeping
      md += `\n## Extras\n\nnot collected: ${String(err.message ?? err)
        .replaceAll(basic, '[header]')
        .replaceAll(password, '[password]')}\n`;
    }
    write('summary.md', md);
  } finally {
    // leak check: the header value and the password must be nowhere in what this run wrote
    const leaks = written.filter((f) => {
      if (!existsSync(join(out, f))) return false;
      const text = readFileSync(join(out, f), 'utf8');
      return text.includes(basic) || text.includes(password);
    });
    if (leaks.length) {
      for (const f of written) rmSync(join(out, f), { force: true });
      console.error(`credentials found in ${leaks.length} output file(s); every file this run wrote was deleted`);
      process.exitCode = 1;
    } else {
      console.log('leak check: clean');
    }
  }
}

main().catch((err) => {
  console.error(String(err.message ?? err));
  process.exit(1);
});
