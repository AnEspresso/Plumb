#!/usr/bin/env node
/* M5: the website, the legal pages and the packet page share one token sheet (tokens.css) and text never uses the brand
 * accents. Plain Node, no browser, no network. The real contrast measurement (axe color-contrast at 390px and 1440px over
 * every built page) is scripts/site-contrast.mjs, run by .github/workflows/site-check.yml. This test holds the cheap parts
 * that cause the failures, so a guard run catches them first:
 *   - tokens.css exists, is copied by scripts/build-site.sh, and every page that styles itself reaches it;
 *   - the text colours in it pass 4.5:1 on every paper and card colour the site puts text on;
 *   - no page or sheet sets text (color:) to --oak, --clay or --sage, or to the old failing greys;
 *   - no page keeps its own copy of the palette.
 * Run: node scripts/harness-tests/siteTokens.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const TOK = read('tokens.css');
const tok = (name) => { const m = new RegExp('--' + name + ':\\s*(#[0-9A-Fa-f]{6})').exec(TOK); return m && m[1]; };

t('tokens.css holds the Refined Paper palette', ['paper', 'surface', 'surface-2', 'ink', 'ink-2', 'ink-3', 'line', 'line-2', 'oak', 'oak-soft', 'clay', 'sage', 'oak-ink', 'clay-ink', 'sage-ink'].every((n) => tok(n)));

/* every colour text sits on across the site: paper, cards, the packet page paper, the tinted chips */
const BACKS = { paper: '#F2EEE6', surface: '#FBF9F4', 'surface-2': '#F7F3EB', 'packet paper': '#EDE8DD', 'clay chip': '#F8EEEA', 'oak note': '#FBF6EE' };
['ink', 'ink-2', 'ink-3', 'oak-ink', 'clay-ink', 'sage-ink'].forEach((n) => {
  const worst = Object.entries(BACKS).map(([b, hex]) => [b, ratio(tok(n), hex)]).sort((a, b) => a[1] - b[1])[0];
  /* --ink-2 is darker still in p.css (#4A443B); the site value is the lighter one, so it is the one held here */
  t('text colour --' + n + ' is 4.5:1 or better on every paper (worst: ' + worst[0] + ' ' + worst[1].toFixed(2) + ')', worst[1] >= 4.5);
});
t('--ink-3 is the app text grey, no longer the 2.91:1 #928B7E', tok('ink-3').toUpperCase() === '#5C554A');

const SHEETS = ['site.css', 'phone.css', 'index.html', 'homeowners.html', 'switch.html', 'pitch-a.html', 'app/privacy.html', 'app/terms.html', 'app/p.html', 'app/h.html', 'app/p.css'];
SHEETS.forEach((f) => {
  const s = read(f);
  const bad = [...s.matchAll(/[^-\w]color:\s*(var\(--(oak|clay|sage)\)|#B0895A|#B0604A|#6F7B58|#928B7E|var\(--oak-soft\))/gi)]
    /* --oak-soft is a text colour only on the dark ink sections, where it is 8.8:1 */
    .filter((m) => !/oak-soft/.test(m[0]) || !/section\.s\.ink/.test(s.slice(Math.max(0, m.index - 80), m.index)));
  t(f + ': no text set to --oak, --clay, --sage or a failing hex', bad.length === 0, bad.map((m) => m[0]).join(' | '));
  t(f + ': no second copy of the palette (--ink-3 or --oak defined here)', !/--(ink-3|oak|oak-ink|paper):\s*#/.test(f === 'app/p.css' ? s.replace(/--paper:#EDE8DD;/, '') : s), 'tokens.css is the one place');
});
t('pages with an inline fill on text avoid the brand oak (pitch-a Field Notes label)', !/<text[^>]*fill="#B0895A"/.test(read('pitch-a.html')));

t('site.css imports tokens.css first', /^\s*(\/\*[\s\S]*?\*\/\s*)*@import url\("tokens\.css"\);/.test(read('site.css')));
['app/privacy.html', 'app/terms.html', 'app/p.html', 'app/h.html'].forEach((f) => t(f + ' links ../tokens.css', /<link rel="stylesheet" href="\.\.\/tokens\.css">/.test(read(f))));
t('the service worker saves tokens.css with the packet page (works offline)', /'\.\.\/tokens\.css'/.test(read('app/sw.js')));

/* The contrast check must measure the colours a reader ends up seeing. The scroll reveal (.rv) fades text in from opacity 0,
   so a page checked mid-fade fails on blended colours (1.2:1 on homeowners.html), and text still below the fold sits at
   opacity 0, which axe skips without a word. Reduced motion shows every .rv at full strength with no fade, so the check
   turns it on before each page loads, and every page that hides .rv must undo it under reduced motion. */
const CHECK = read('scripts/site-contrast.mjs');
const reduceAt = CHECK.search(/emulateMediaFeatures\(\[\{\s*name:\s*'prefers-reduced-motion',\s*value:\s*'reduce'\s*\}\]\)/);
t('the contrast check turns on reduced motion before each page loads', reduceAt > 0 && reduceAt < CHECK.indexOf('page.goto('));
t('the contrast check fails a page that still has faded text when it measures', /getComputedStyle\([^)]*\)\.opacity/.test(CHECK));
SHEETS.forEach((f) => {
  const s = read(f);
  if (!/\.rv\s*\{[^}]*opacity:\s*0/.test(s)) return;
  const rm = /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{([\s\S]*?)\n\}/.exec(s);
  t(f + ': hides .rv, and shows it at full strength under reduced motion', !!rm && /\.rv\s*\{[^}]*opacity:\s*1/.test(rm[1]));
});

/* the build copies it next to site.css, so /tokens.css and ../tokens.css from /app/ both resolve */
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'siteTokens-')), '_site');
const b = spawnSync('bash', [path.join(ROOT, 'scripts', 'build-site.sh'), out], { cwd: ROOT, encoding: 'utf8' });
t('the site build succeeds', b.status === 0, b.stdout + b.stderr);
t('the site build copies tokens.css next to site.css', fs.existsSync(path.join(out, 'tokens.css')) && fs.existsSync(path.join(out, 'site.css')));
t('the built tokens.css is the repo file', fs.existsSync(path.join(out, 'tokens.css')) && fs.readFileSync(path.join(out, 'tokens.css'), 'utf8') === TOK);

/* S11: buttons, corners and headings come from the shared tokens, so the site and the app look like one product.
   The rule is a function so it is also run on a known-bad sheet below, proving it catches the old look. */
const siteLook = (css) => {
  const bad = [];
  if (/border-radius:\s*999px/.test(css)) bad.push('a fully round button or pill (999px): use var(--r-btn)');
  if (/--r:\s*\d+px|--r-sm:\s*\d+px/.test(css)) bad.push('site.css sets its own --r or --r-sm: the corners live in tokens.css');
  const btn = /\n\.btn\{([^}]*)\}/.exec(css);
  if (!btn || !/border-radius:\s*var\(--r-btn\)/.test(btn[1])) bad.push('.btn corners are not var(--r-btn)');
  if (!btn || !/min-height:\s*var\(--tap\)/.test(btn[1])) bad.push('.btn is not at least var(--tap) high');
  /* the wordmark is the one place that sets Fraunces; every heading uses the shared serif */
  const fr = [...css.matchAll(/([^{}]+)\{[^}]*font-family:\s*(?:'Fraunces'|var\(--f-mark\))[^}]*\}/g)].map((m) => m[1].trim());
  const extra = fr.filter((sel) => !/\.brand \.wm|\.phone \.wm-row \.w\b|h1\.wm/.test(sel));
  if (extra.length) bad.push('Fraunces on a heading: ' + extra.join(', '));
  if (/'Source Serif 4'|'Hanken Grotesk'/.test(css.replace(/\/\*[\s\S]*?\*\//g, ''))) bad.push('a font stack written out: use var(--f-serif) or var(--f-sans)');
  return bad;
};
const SITE = read('site.css');
t('site.css: buttons, corners and headings use the shared tokens', siteLook(SITE).length === 0, siteLook(SITE).join(' | '));
const OLD = '.btn{padding:12px 20px;border-radius:999px;}\n.pw h3{font-family:\'Fraunces\',Georgia,serif;}\n:root{--r:18px;}';
t('the S11 rule catches the old look (round buttons, own corners, Fraunces headings)', siteLook(OLD).length >= 4, siteLook(OLD).join(' | '));

/* The contrast check must find a stylesheet however a page links it: 404.html is served at any depth, so it links
   /site.css?v=... from the root, and the version tag must not be read as part of the file name. */
(async () => {
  const { localSheets } = await import(require('url').pathToFileURL(path.join(ROOT, 'scripts', 'site-contrast.mjs')).href);
  const link = (href) => localSheets('<link rel="stylesheet" href="' + href + '">', '/index.html', out).sort().join(' ');
  t('the contrast check finds a relative sheet with a version tag', link('site.css?v=how7') === '/site.css /tokens.css', link('site.css?v=how7'));
  t('the contrast check finds a root sheet with a version tag', link('/site.css?v=how7') === '/site.css /tokens.css', link('/site.css?v=how7'));
  const nf = localSheets(read('404.html'), '/404.html', out);
  t('404.html reaches tokens.css from the site root', /href="\/site\.css/.test(read('404.html')) && nf.includes('/tokens.css'), nf.join(' '));

  if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
  console.log('\nall site token checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
