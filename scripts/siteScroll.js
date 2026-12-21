#!/usr/bin/env node
/* No sideways scroll on a phone: build the public site, open every published page at 390px wide in real Chrome
 * (puppeteer, pinned in package.json) and fail if the page is wider than the screen.
 * The home page main button (.hero-cta .btn) must also end inside the first 390x844 screen (audit S12).
 * Run: node scripts/siteScroll.js        (CI: the browser job in qa.yml, where Chrome is installed by npm ci)
 *
 * Why: pitch-a.html scrolled 111px sideways on a 390px phone because a later 3-column rule in site.css beat the
 * 1-column phone rule. Nobody saw it until the audit. A real browser is the only thing that measures this, so
 * every page in the built _site is measured, not just the one that broke.
 *
 * The app shell is skipped here: app/index.html and app/plumb.html are the signed-in app (qa.js and the sim walk
 * it), and app/p.html needs a live packet link. Everything else under _site that is an .html page is checked.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WIDTH = 390;
const HEIGHT = 844;
const SKIP = new Set(['app/index.html', 'app/plumb.html', 'app/p.html']);

function pagesIn(dir, base) {
  base = base || dir;
  let out = [];
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) out = out.concat(pagesIn(full, base));
    else if (name.name.endsWith('.html')) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.filter((p) => !SKIP.has(p)).sort();
}

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.mp3': 'audio/mpeg' };

function serve(dir) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    const file = path.join(dir, rel.endsWith('/') ? rel + 'index.html' : rel);
    if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-scroll-'));
  const site = path.join(tmp, '_site');
  const b = cp.spawnSync('bash', [path.join(ROOT, 'scripts', 'build-site.sh'), site], { cwd: ROOT, encoding: 'utf8' });
  if (b.status !== 0) { console.log('FAIL site build\n' + (b.stdout + b.stderr).slice(-400)); process.exit(1); }

  const pages = pagesIn(site);
  if (!pages.includes('index.html') || !pages.includes('pitch-a.html')) { console.log('FAIL the built site is missing index.html or pitch-a.html: ' + pages.join(', ')); process.exit(1); }

  const server = await serve(site);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const puppeteer = require('puppeteer');
  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  let fails = 0;
  try {
    for (const p of pages) {
      const page = await browser.newPage();
      await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await page.goto(origin + '/' + p, { waitUntil: 'networkidle0', timeout: 30000 });
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      const ok = w <= WIDTH;
      console.log((ok ? 'ok   ' : 'FAIL ') + p + ' is ' + w + 'px wide at ' + WIDTH + 'px' + (ok ? '' : ' (' + (w - WIDTH) + 'px of sideways scroll)'));
      if (!ok) fails++;
      if (p === 'index.html') {
        /* S12: the main button of the home page sits inside the first screen, no scrolling: a 390x844 phone and a 1440x900 desktop */
        for (const [w, h, mobile] of [[WIDTH, HEIGHT, true], [1440, 900, false]]) {
          await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
          const r = await page.evaluate(() => { const b = document.querySelector('.hero-cta .btn'); if (!b) return null; const x = b.getBoundingClientRect(); return { top: Math.round(x.top), bottom: Math.round(x.bottom) }; });
          const inView = !!r && r.top >= 0 && r.bottom <= h;
          console.log((inView ? 'ok   ' : 'FAIL ') + 'index.html main button ' + (r ? 'ends at ' + r.bottom + 'px of a ' + w + 'x' + h + ' screen' : 'is missing'));
          if (!inView) fails++;
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (fails) { console.log('\n' + fails + ' page(s) scroll sideways at ' + WIDTH + 'px'); process.exit(1); }
  console.log('\nall ' + pages.length + ' pages fit a ' + WIDTH + 'px phone');
})().catch((e) => { console.log('FAIL ' + (e && e.message)); process.exit(1); });
