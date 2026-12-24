#!/usr/bin/env node
/* No sideways scroll on a phone: build the public site, open every published page at 390px wide in real Chrome
 * (puppeteer, pinned in package.json) and fail if the page is wider than the screen.
 * The home page main button (.hero-cta .btn) must also end inside the first 390x844 screen (audit S12).
 * The home page drawing must show whole on a phone and a desktop: the oak, the family and the house, with every number on it at
 * least 48px to tap and changing the record below it (#490: the first phone version cut the family and both ends of the house off).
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

/* Runs in the page. Clipping inside the drawing never shows up as page width, so each part is measured against its frame.
 * w2 and w3 are the outlines of the house; the texture inside them is clipped on purpose and is left out. */
function measureDrawing() {
  const bad = [], frame = document.querySelector('.hero .draw');
  if (!frame) return ['the drawing is missing'];
  const box = (els) => els.map((e) => e.getBoundingClientRect()).reduce((a, r) => ({ l: Math.min(a.l, r.left), t: Math.min(a.t, r.top), r: Math.max(a.r, r.right), b: Math.max(a.b, r.bottom) }), { l: 1e9, t: 1e9, r: -1e9, b: -1e9 });
  const f = box([frame]), px = (o) => [o.l, o.t, o.r, o.b].map((n) => Math.round(n)).join(',');
  const edge = { l: Math.max(f.l, 0), t: f.t, r: Math.min(f.r, document.documentElement.clientWidth), b: f.b };
  for (const [name, sel] of [['oak', '.hero .oak circle,.hero .oak path'], ['house', '.hero .house .w2,.hero .house .w3'], ['family', '.hero .family .pe0,.hero .family .pe1,.hero .family .pe2,.hero .family .pe3']]) {
    const els = [...document.querySelectorAll(sel)];
    if (!els.length) { bad.push('no ' + name + ' in the drawing'); continue; }
    const b = box(els);
    if (b.l < edge.l || b.r > edge.r || b.t < edge.t || b.b > edge.b) bad.push('the ' + name + ' is cut off: ' + px(b) + ' in ' + px(edge));
  }
  const pins = [...document.querySelectorAll('.hero .pin')], record = () => document.getElementById('tb').textContent, seen = new Set();
  if (!pins.length) bad.push('no numbers on the drawing');
  for (const p of pins) {
    const r = p.getBoundingClientRect(), name = p.getAttribute('aria-label');
    if (r.width < 48 || r.height < 48) bad.push(name + ' is ' + r.width + 'x' + r.height + ', under 48px');
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || hit.closest('.pin') !== p) { bad.push(name + ' cannot be tapped in the middle'); continue; }
    p.click();
    if (p.getAttribute('aria-pressed') !== 'true') bad.push(name + ' does not stay picked');
    seen.add(record());
  }
  if (seen.size !== pins.length) bad.push('the ' + pins.length + ' numbers show ' + seen.size + ' different records');
  return bad;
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
      page.on('pageerror', (e) => { console.log('FAIL ' + p + ' script error: ' + (e && e.message)); fails++; });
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
          await page.evaluate(() => { const d = document.querySelector('.hero .draw'); if (d) d.scrollIntoView({ block: 'center', behavior: 'instant' }); });
          const bad = await page.evaluate(measureDrawing);
          console.log((bad.length ? 'FAIL ' : 'ok   ') + 'index.html drawing on a ' + w + 'x' + h + ' screen ' + (bad.length ? bad.join('; ') : 'shows the whole oak, family and house, and every number can be tapped'));
          if (bad.length) fails++;
          await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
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
