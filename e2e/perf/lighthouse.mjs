// Lighthouse baseline on staging: home, category, product, landing, N runs each (mobile, simulated throttling).
//   STAGING_AUTH_FILE=<curl config> node e2e/perf/lighthouse.mjs --base https://staging... --out <dir> [--runs 5]
// Lighthouse comes from `npx --yes lighthouse@13.8.0` (npm cache only, not a repo dependency). The Basic header goes
// to Lighthouse through a temp file that is deleted in `finally`; it is stripped from every saved LHR, and the out
// folder is searched for the header and the password at the end (a hit deletes the JSONs and exits 1).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readHttpCredentials } from '../support/auth-file.mjs';
import { summarize, toMarkdown } from './summary.mjs';
import { runExtras } from './extras.mjs';

const LIGHTHOUSE = 'lighthouse@13.8.0';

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
  const basic = Buffer.from(`${username}:${password}`).toString('base64');
  const headers = { Authorization: `Basic ${basic}` };
  const { pages, total } = await discoverPages(base, headers);
  const chrome = await chromePath();
  const tmp = mkdtempSync(join(tmpdir(), 'lh-'));
  const headerFile = join(tmp, 'headers.json');
  const summaries = {};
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
          '--quiet',
        ];
        const res = spawnSync('npx', args, {
          shell: process.platform === 'win32',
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
        writeFileSync(join(out, `${name}-${n}.json`), JSON.stringify(lhr));
        lhrs.push(lhr);
        console.log(
          `${name} run ${n}/${runs}: LCP ${Math.round(lhr.audits['largest-contentful-paint'].numericValue)} ms`,
        );
      }
      summaries[name] = summarize(lhrs);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  let md = `# Lighthouse baseline\n\n${base}, mobile, simulated throttling, median of ${runs} runs, ${new Date().toISOString().slice(0, 10)}.\n\n`;
  md += toMarkdown(summaries);
  if (!pages.landing) md += '\nlanding: none published on staging\n';
  md += `\nCatalog: ${total} products on staging.\n`;
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summaries, null, 2));
  md += '\n' + (await runExtras(base, headers, pages));
  writeFileSync(join(out, 'summary.md'), md);

  // leak check: the header value and the password must be nowhere in the output folder
  const leaks = readdirSync(out).filter((f) => {
    const text = readFileSync(join(out, f), 'utf8');
    return text.includes(basic) || text.includes(password);
  });
  if (leaks.length) {
    for (const f of readdirSync(out)) if (f.endsWith('.json')) rmSync(join(out, f));
    console.error(`credentials found in ${leaks.length} output file(s); JSONs deleted`);
    process.exit(1);
  }
  console.log('leak check: clean');
}

main().catch((err) => {
  console.error(String(err.message ?? err));
  process.exit(1);
});
