// Flicker between pages (owner note, 9d-1 Task 4): measures, does not fix.
//   STAGING_AUTH_FILE=<curl config> node e2e/perf/flicker.mjs --base https://staging... --out <dir> [--passes 2]
// Flow per width (375, 1280) × theme (light, dark) × pass: first load of home → category (a room mega-menu link; the drawer on
// mobile) → product (first card) → home (logo) → back → forward. Per step it records: full document load or not, the
// API requests the browser made (on a full load, matched against the SSR transfer-state entries = transfer-cache
// misses), data-theme changes, font `loadingdone`, layout shifts with their sources, a <main> text/height timeline,
// and CDP screencast frames for the first second (uniform frames below the header = blank). Output: videos, frame
// strips, measurements.json. Read-only: no sign-in, no cart, no forms. No HAR and no traces (they keep headers);
// basic auth goes only through Playwright's httpCredentials for the one origin and is never printed. At the end every
// file the run wrote under --out is searched for the Basic value and the password (leak-check.mjs; a hit deletes them
// and exits 1).
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { chromium } from '@playwright/test';
import { readHttpCredentials } from '../support/auth-file.mjs';
import { filesWrittenSince, leakCheck } from './leak-check.mjs';
import { mainGaps, stepOrigin } from './timeline.mjs';

const WIDTHS = [
  { name: 'mobile', viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: 'desktop', viewport: { width: 1280, height: 800 } },
];
const THEMES = ['light', 'dark'];
const FRAME_WINDOW_MS = 1000;
const SETTLE_MS = 3000;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

// Runs in every document before its own scripts; everything is in performance.now() of that document.
function probe() {
  const flk = { cls: [], fonts: [], theme: [], main: [], ngState: null, timeOrigin: performance.timeOrigin };
  Object.defineProperty(window, '__flk', { value: flk });
  const describe = (node) => {
    if (!node || node.nodeType !== 1) return node ? node.nodeName : null;
    const el = /** @type {Element} */ (node);
    const cls =
      typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    return el.tagName.toLowerCase() + cls;
  };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        flk.cls.push({
          t: Math.round(e.startTime),
          value: e.value,
          hadRecentInput: e.hadRecentInput,
          sources: (e.sources ?? []).map((s) => ({
            node: describe(s.node),
            from: s.previousRect && [s.previousRect.y, s.previousRect.height].map(Math.round),
            to: s.currentRect && [s.currentRect.y, s.currentRect.height].map(Math.round),
          })),
        });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {
    /* no layout-shift support */
  }
  document.fonts?.addEventListener('loadingdone', (e) => {
    flk.fonts.push({ t: Math.round(performance.now()), faces: e.fontfaces.map((f) => `${f.family} ${f.weight}`) });
  });
  // documentElement does not exist yet when an init script runs: observe the document and read it lazily.
  const html = () => document.documentElement;
  const theme = () => {
    const v = html()?.getAttribute('data-theme') ?? null;
    const last = flk.theme[flk.theme.length - 1];
    if (!last || last.v !== v) flk.theme.push({ t: Math.round(performance.now()), v });
  };
  let queued = false;
  const sample = () => {
    queued = false;
    theme();
    if (!flk.ngState) {
      const s = document.getElementById('ng-state');
      if (s?.textContent) flk.ngState = s.textContent;
    }
    const main = document.querySelector('main');
    if (!main || !document.body) return;
    const row = {
      text: (main.textContent ?? '').replace(/\s+/g, ' ').trim().length,
      height: Math.round(main.getBoundingClientRect().height),
      imgs: main.querySelectorAll('img').length,
      cards: main.querySelectorAll('a[href^="/product/"]').length,
      bg: getComputedStyle(document.body).backgroundColor,
    };
    const last = flk.main[flk.main.length - 1];
    if (!last || ['text', 'height', 'imgs', 'cards', 'bg'].some((k) => last[k] !== row[k])) {
      flk.main.push({ t: Math.round(performance.now()), ...row });
    }
  };
  new MutationObserver(() => {
    theme();
    if (!queued) {
      queued = true;
      requestAnimationFrame(sample);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  document.addEventListener('DOMContentLoaded', sample);
}

/** URLs the SSR render put into TransferState (the `u` field Angular stores with each cached response). */
function transferStateUrls(ngState) {
  if (!ngState) return [];
  try {
    const state = JSON.parse(ngState);
    return Object.values(state)
      .filter((v) => v && typeof v === 'object' && typeof v.u === 'string')
      .map((v) => v.u);
  } catch {
    return ['(ng-state not JSON)'];
  }
}

const pathOf = (url) => {
  try {
    const u = new URL(url, 'http://x');
    return u.pathname;
  } catch {
    return url;
  }
};

async function analyseFrame(buffer, headerFraction) {
  const img = sharp(buffer);
  const { width, height } = await img.metadata();
  const top = Math.round(height * headerFraction);
  const stats = await sharp(buffer)
    .extract({ left: 0, top, width, height: height - top })
    .greyscale()
    .stats();
  const whole = await sharp(buffer).greyscale().stats();
  const { mean, stdev } = stats.channels[0];
  return {
    meanBelowHeader: Math.round(mean),
    stdevBelowHeader: Math.round(stdev * 10) / 10,
    meanWhole: Math.round(whole.channels[0].mean),
    blank: stdev < 4,
  };
}

async function frameStrip(frames, file) {
  if (frames.length === 0) return;
  const picked = frames.length <= 12 ? frames : frames.filter((_, i) => i % Math.ceil(frames.length / 12) === 0);
  const meta = await sharp(picked[0].buffer).metadata();
  const w = 200;
  const h = Math.round((meta.height / meta.width) * w);
  const tiles = await Promise.all(
    picked.map(async (f, i) => {
      const label = Buffer.from(
        `<svg width="${w}" height="22"><rect width="${w}" height="22" fill="black"/>` +
          `<text x="4" y="16" font-size="14" fill="${f.blank ? 'red' : 'white'}" font-family="sans-serif">` +
          `+${f.ms} ms${f.blank ? ' BLANK' : ''}</text></svg>`,
      );
      const tile = await sharp(f.buffer)
        .resize(w, h)
        .composite([{ input: label, top: 0, left: 0 }])
        .png()
        .toBuffer();
      return { input: tile, top: 0, left: i * (w + 4) };
    }),
  );
  await sharp({
    create: { width: picked.length * (w + 4), height: h, channels: 3, background: { r: 128, g: 128, b: 128 } },
  })
    .composite(tiles)
    .png()
    .toFile(file);
}

async function launch() {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    console.warn(`bundled Chromium failed (${String(error.message).split('\n')[0]}); using channel chrome`);
    return chromium.launch({ headless: true, channel: 'chrome' });
  }
}

async function runFlow(browser, base, credentials, width, theme, pass, out) {
  const id = `${width.name}-${width.viewport.width}-${theme}-p${pass}`;
  const videoDir = join(out, 'video-tmp');
  const { name: _name, ...device } = width;
  const context = await browser.newContext({
    ...device,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    colorScheme: theme,
    httpCredentials: { ...credentials, origin: new URL(base).origin },
    recordVideo: { dir: videoDir, size: width.viewport },
  });
  if (theme === 'dark') {
    await context.addCookies([{ name: 'hg-theme', value: 'dark', url: base }]);
  }
  await context.addInitScript(probe);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  const requests = [];
  let docRequests = 0;
  page.on('request', (r) => {
    if (r.frame() !== page.mainFrame()) return;
    if (r.resourceType() === 'document') docRequests++;
    if (/\/(api|media)\//.test(new URL(r.url()).pathname) || r.resourceType() === 'font') {
      requests.push({ at: Date.now(), method: r.method(), type: r.resourceType(), path: new URL(r.url()).pathname });
    }
  });
  const consoleNg = [];
  page.on('console', (m) => {
    const text = m.text();
    if (/NG0\d{3}/.test(text)) consoleNg.push(text.slice(0, 200));
  });

  let frames = [];
  // wall time of the click that starts a step (frame offsets and SPA request times count from it)
  let clickWall = 0;
  // in-page performance.now() of that click when the action set it (mobile category: after the drawer opened)
  let tapNow;
  let capturing = false;
  cdp.on('Page.screencastFrame', (f) => {
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    if (capturing) frames.push({ wall: f.metadata.timestamp * 1000, buffer: Buffer.from(f.data, 'base64') });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: width.viewport.width });

  const steps = [];
  const headerFraction = width.name === 'mobile' ? 0.2 : 0.18;

  async function step(name, action) {
    const before = await page.evaluate(() => [performance.timeOrigin, performance.now()]).catch(() => [0, 0]);
    const docsBefore = docRequests;
    const reqFrom = requests.length;
    frames = [];
    capturing = true;
    clickWall = Date.now();
    tapNow = undefined;
    await action();
    await page.waitForTimeout(SETTLE_MS);
    capturing = false;
    const flk = await page.evaluate(() => {
      const f = window.__flk;
      return {
        timeOrigin: f.timeOrigin,
        now: performance.now(),
        cls: f.cls,
        fonts: f.fonts,
        theme: f.theme,
        main: f.main,
        ngState: f.ngState,
        navEntries: performance.getEntriesByType('navigation').length,
        url: location.pathname + location.search,
      };
    });
    const fullLoad = flk.timeOrigin !== before[0] || docRequests > docsBefore;
    // time origin of the action inside the (new or same) document: the tap, when the action recorded one
    const { since, actionOffsetMs } = stepOrigin({ fullLoad, stepNow: before[1], tapNow });
    const toPage = (wall) => Math.round(wall - (fullLoad ? flk.timeOrigin : clickWall));
    const api = requests.slice(reqFrom).map((r) => ({ ...r, ms: toPage(r.at), at: undefined }));
    const ssrUrls = fullLoad ? transferStateUrls(flk.ngState) : [];
    const ssrPaths = new Set(ssrUrls.map(pathOf));
    const misses = fullLoad
      ? api.filter((r) => r.method === 'GET' && r.path.startsWith('/api/') && ssrPaths.has(r.path))
      : [];
    const analysed = [];
    for (const f of frames) {
      const ms = Math.round(f.wall - clickWall);
      if (ms > FRAME_WINDOW_MS + (fullLoad ? 2000 : 0)) continue;
      analysed.push({ ms, ...(await analyseFrame(f.buffer, headerFraction)), buffer: f.buffer });
    }
    const n = steps.length;
    const stripFile = `strip-${id}-${n}-${name}.png`;
    await frameStrip(analysed, join(out, stripFile));
    const lumJumps = [];
    for (let i = 1; i < analysed.length; i++) {
      const d = analysed[i].meanWhole - analysed[i - 1].meanWhole;
      if (Math.abs(d) >= 60)
        lumJumps.push({ ms: analysed[i].ms, from: analysed[i - 1].meanWhole, to: analysed[i].meanWhole });
    }
    steps.push({
      name,
      url: flk.url,
      fullLoad,
      documentRequests: docRequests - docsBefore,
      navigationEntries: flk.navEntries,
      timeBase: fullLoad ? 'ms since navigation start' : 'ms since the click',
      actionOffsetMs,
      apiRequests: api,
      transferState: fullLoad ? { entries: ssrUrls.length, urls: ssrUrls } : undefined,
      transferCacheMisses: misses.map((r) => `${r.path} @${r.ms}ms`),
      theme: flk.theme.filter((r) => r.t >= since).map((r) => ({ ms: r.t - since, v: r.v })),
      fontsLoadingDone: flk.fonts.filter((r) => r.t >= since).map((r) => ({ ms: r.t - since, faces: r.faces })),
      layoutShifts: flk.cls.filter((r) => r.t >= since).map((r) => ({ ...r, ms: r.t - since, t: undefined })),
      clsSum:
        Math.round(flk.cls.filter((r) => r.t >= since && !r.hadRecentInput).reduce((s, r) => s + r.value, 0) * 1e4) /
        1e4,
      main: flk.main.filter((r) => r.t >= since).map((r) => ({ ...r, ms: r.t - since, t: undefined })),
      mainEmpty: mainGaps(flk.main, since),
      frames: analysed.map(({ buffer: _b, ...rest }) => rest),
      blankFrames: analysed.filter((f) => f.blank).map((f) => f.ms),
      luminanceJumps: lumJumps,
      strip: stripFile,
    });
    console.log(
      `${id} ${name}: full=${fullLoad} api=${api.filter((r) => r.path.startsWith('/api/')).length} ` +
        `misses=${misses.length} blank=${analysed.filter((f) => f.blank).length}/${analysed.length} ` +
        `cls=${steps[n].clsSum} main-empty=${JSON.stringify(steps[n].mainEmpty)}`,
    );
  }

  await step('first-load-home', () => page.goto(base + '/', { waitUntil: 'load' }));
  await step('to-category', async () => {
    if (width.name === 'mobile') {
      await page.locator('button.only-mobile[aria-label="תפריט"]').click();
      await page.locator('dialog.drawer a[href^="/category/"]').first().waitFor();
      // the frames and offsets start at the link tap, not at the drawer opening
      frames = [];
      clickWall = Date.now();
      tapNow = await page.evaluate(() => performance.now());
      const link = page.locator('dialog.drawer ul a[href^="/category/"]').last();
      await link.click();
    } else {
      // Since D4 the desktop nav holds one button per room; its mega-menu holds the furniture-type links.
      await page.locator('nav.nav-desktop button.nav-room').first().click();
      await page.locator('nav.nav-desktop .mega.open a[href^="/category/"]').first().waitFor();
      frames = [];
      clickWall = Date.now();
      tapNow = await page.evaluate(() => performance.now());
      await page.locator('nav.nav-desktop .mega.open a[href^="/category/"]').first().click();
    }
  });
  await step('to-product', () => page.locator('main a[href^="/product/"]').first().click());
  await step('to-home-logo', () => page.locator('header a.logo').click());
  await step('back', () => page.goBack());
  await step('forward', () => page.goForward());

  await cdp.send('Page.stopScreencast').catch(() => {});
  const video = page.video();
  await context.close();
  const videoFile = `video-${id}.webm`;
  if (video) renameSync(await video.path(), join(out, videoFile));
  return { id, width: width.viewport.width, theme, pass, video: videoFile, ngConsole: consoleNg, steps };
}

async function main() {
  const base = arg('base');
  const out = arg('out');
  const passes = Number(arg('passes', '2'));
  if (!base || !out) throw new Error('usage: --base <url> --out <dir> [--passes 2]');
  if (!process.env.STAGING_AUTH_FILE) throw new Error('STAGING_AUTH_FILE is not set');
  const credentials = readHttpCredentials(process.env.STAGING_AUTH_FILE);
  const basic = Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64');
  mkdirSync(out, { recursive: true });
  // a second's margin for file systems with coarse timestamps
  const startedAt = Date.now() - 1000;
  try {
    const browser = await launch();
    const version = browser.version();
    const runs = [];
    try {
      for (const width of WIDTHS) {
        for (const theme of THEMES) {
          for (let pass = 1; pass <= passes; pass++) {
            runs.push(await runFlow(browser, base, credentials, width, theme, pass, out));
          }
        }
      }
    } finally {
      await browser.close();
    }
    writeFileSync(
      join(out, 'measurements.json'),
      JSON.stringify({ base, measuredAt: new Date().toISOString(), browser: version, runs }, null, 2),
    );
    console.log(`wrote ${runs.length} runs to ${out}`);
  } finally {
    // leak check: the Basic value and the password must be nowhere in what this run wrote (videos and PNGs included)
    leakCheck(filesWrittenSince(out, startedAt), [basic, credentials.password]);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
