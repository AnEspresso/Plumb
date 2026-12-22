#!/usr/bin/env node
/* Website contrast check (audit M5): builds the public site exactly as the Publish site workflow does, opens every built
 * page in real Chrome at 390px (a phone) and 1440px (a desktop), and runs axe-core color-contrast. Any violation fails.
 *
 *   node scripts/site-contrast.mjs            build into a temp folder, check every page
 *   node scripts/site-contrast.mjs --dir X    check an already built folder X (skips the build)
 *
 * Also fails when a built page links a local stylesheet that the build did not copy (the way a missing tokens.css would
 * silently leave a page on fallback colours), and when a page has no colour sheet at all.
 *
 * Needs the root packages from npm ci (puppeteer, axe-core). Nothing here touches the network: every request that is not
 * to the local server is refused, so the result does not depend on Google Fonts being reachable.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIEWPORTS = [{ name: '390px', width: 390, height: 844, mobile: true }, { name: '1440px', width: 1440, height: 900, mobile: false }];
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.txt': 'text/plain' };

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

/* Local stylesheets a page pulls in: <link rel="stylesheet" href> and @import in a linked or inline sheet, one level of @import. */
export function localSheets(html, pageUrlPath, siteDir) {
  const found = new Set();
  const refs = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel=["']?stylesheet/i.test(m[0])) continue;
    const h = /href=["']([^"']+)["']/i.exec(m[0]);
    if (h) refs.push(h[1]);
  }
  for (const m of html.matchAll(/@import\s+(?:url\()?["']?([^"')\s;]+)/gi)) refs.push(m[1]);
  const queue = refs.map((r) => ({ ref: r, from: pageUrlPath }));
  while (queue.length) {
    const { ref, from } = queue.shift();
    if (/^(https?:)?\/\//i.test(ref) || /^data:/i.test(ref)) continue;
    const file0 = ref.split(/[?#]/)[0]; /* a version tag (?v=...) is not part of the file name, on a root link either */
    const abs = path.posix.normalize(file0.startsWith('/') ? file0 : path.posix.join(path.posix.dirname(from), file0));
    if (found.has(abs)) continue;
    found.add(abs);
    const file = path.join(siteDir, abs);
    if (fs.existsSync(file) && abs.endsWith('.css')) {
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/@import\s+(?:url\()?["']?([^"')\s;]+)/gi)) queue.push({ ref: m[1], from: abs });
    }
  }
  return [...found];
}

function serve(dir) {
  return new Promise((res) => {
    const srv = http.createServer((req, resp) => {
      const clean = decodeURIComponent(req.url.split('?')[0]);
      let f = path.join(dir, clean);
      if (!f.startsWith(dir)) { resp.writeHead(403); resp.end(); return; }
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
      if (!fs.existsSync(f)) { resp.writeHead(404); resp.end('not found'); return; }
      resp.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      resp.end(fs.readFileSync(f));
    });
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}

async function main() {
  let dir = arg('--dir');
  if (dir) dir = path.resolve(dir);
  else {
    dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'site-contrast-')), '_site');
    const b = spawnSync('bash', [path.join(ROOT, 'scripts', 'build-site.sh'), dir], { cwd: ROOT, encoding: 'utf8' });
    if (b.status !== 0) { console.error('Site build failed:\n' + b.stdout + b.stderr); process.exit(1); }
  }
  /* The app itself (app/index.html is a copy of app/plumb.html) is a signed-in product with its own palette block and its own
     axe check in app/qa.js on every screen. This check is for the website, the legal pages and the packet page. */
  const APP = /^\/app\/(index|plumb)\.html$/;
  const pages = walk(dir).filter((f) => f.endsWith('.html')).map((f) => '/' + path.relative(dir, f).split(path.sep).join('/')).filter((p) => !APP.test(p)).sort();
  if (!pages.length) { console.error('No built pages found in ' + dir); process.exit(1); }

  let bad = 0;
  const fail = (m) => { bad++; console.log('  FAIL ' + m); };

  /* every page must reach tokens.css (directly or through site.css): the palette lives there */
  for (const p of pages) {
    const sheets = localSheets(fs.readFileSync(path.join(dir, p), 'utf8'), p, dir);
    for (const s of sheets) if (!fs.existsSync(path.join(dir, s))) fail(p + ' links ' + s + ' but the build did not copy it');
    /* the one redirect-only page has no styles */
    const own = p === '/pitch-b.html';
    if (!own && !sheets.includes('/tokens.css')) fail(p + ' does not reach /tokens.css (link it, or load site.css, which imports it)');
  }

  const puppeteer = require('puppeteer');
  const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  const srv = await serve(dir);
  const origin = 'http://127.0.0.1:' + srv.address().port;
  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  let nodes = 0;
  try {
    for (const vp of VIEWPORTS) {
      for (const p of pages) {
        const page = await browser.newPage();
        await page.setBypassCSP(true);
        await page.setViewport({ width: vp.width, height: vp.height, isMobile: vp.mobile, deviceScaleFactor: 1 });
        /* Measure the colours a reader ends up seeing. The scroll reveal (.rv) fades text in from opacity 0: checked mid-fade
           it fails on blended colours, and text below the fold sits at opacity 0, which axe skips silently. Reduced motion
           (set before load, since page scripts read it on start) shows all of it at full strength with no fade. */
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        await page.setRequestInterception(true);
        page.on('request', (r) => { if (r.url().startsWith(origin) || r.url().startsWith('data:')) r.continue(); else r.abort(); });
        await page.goto(origin + p, { waitUntil: 'load', timeout: 30000 });
        await page.evaluate(() => document.fonts && document.fonts.ready);
        /* any finite animation still running is waited out (capped), then text still faded would be skipped or misread */
        await page.evaluate(() => Promise.race([
          Promise.all(document.getAnimations().filter((a) => { const t = a.effect && a.effect.getComputedTiming(); return t && Number.isFinite(t.endTime); }).map((a) => a.finished.catch(() => null))),
          new Promise((r) => setTimeout(r, 3000)),
        ]));
        const faded = await page.evaluate(() => [...document.querySelectorAll('body *')]
          .filter((e) => e.textContent.trim() && e.getClientRects().length && Number(getComputedStyle(e).opacity) > 0 && Number(getComputedStyle(e).opacity) < 1 && e.closest('.rv'))
          .map((e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '')));
        const hidden = await page.evaluate(() => [...document.querySelectorAll('.rv')].filter((e) => Number(getComputedStyle(e).opacity) === 0).length);
        if (faded.length) fail(vp.name + ' ' + p + ': text still fading when measured (' + faded.slice(0, 3).join(', ') + ')');
        if (hidden) fail(vp.name + ' ' + p + ': ' + hidden + ' reveal item(s) still at opacity 0, so the check could not see them');
        await page.evaluate(axeSrc);
        const out = await page.evaluate(async () => {
          const r = await window.axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] });
          return r.violations.flatMap((v) => v.nodes.map((n) => ({ target: n.target.join(' '), msg: (n.any[0] && n.any[0].message) || n.failureSummary })));
        });
        console.log((out.length ? 'FAIL ' : 'ok   ') + vp.name + ' ' + p + (out.length ? ' (' + out.length + ' failing)' : ''));
        for (const n of out.slice(0, 8)) console.log('       ' + n.target + ': ' + String(n.msg).slice(0, 160));
        if (out.length > 8) console.log('       ... and ' + (out.length - 8) + ' more');
        nodes += out.length;
        await page.close();
      }
    }
  } finally {
    await browser.close();
    srv.close();
  }
  if (nodes) bad++;
  console.log((bad ? 'FAILED: ' : 'PASSED: ') + pages.length + ' pages x ' + VIEWPORTS.length + ' viewports, ' + nodes + ' failing nodes' + (bad && !nodes ? ', plus a stylesheet or faded-text problem listed above' : ''));
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
