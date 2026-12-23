#!/usr/bin/env node
/* #467 (phase 1 of the plumb.html split, audit item N8): the app's styles live in app/plumb.css, with one set of tokens.
 *
 * Why: the styles sat inside app/plumb.html in seven <style> blocks, and the shared values were written out eight times. Two of
 * those were :root blocks that disagreed (--r 18px and 16px, --r-sm 13px and 10px), so the value a person read first was not
 * the one on the screen. Six more were copies of one screen palette. This fails when
 *   1. the page grows a <style> block again, or stops linking plumb.css with its own release number;
 *   2. a second :root appears, a token is written twice in it, or a screen repeats a value it already gets from :root;
 *   3. the screen palette is copied into another rule instead of being said once;
 *   4. the worker does not save the exact address the page asks for, or serves the wrong thing for it: the saved styles first,
 *      the last saved styles when there is no signal or the signal is stuck, never index.html, and never a failed answer kept;
 *   5. the test page (app/appfile.js, pageSource) loses a block, or the test servers send the styles as a web page.
 * Pure Node, no network. Run: node scripts/harness-tests/appCss.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { pageSource, contentType, STYLES } = require('../../app/appfile.js');
const { plumbVersion, stylesVersion } = require('../lib/release.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const APP = path.join(__dirname, '..', '..', 'app');
const html = fs.readFileSync(path.join(APP, 'plumb.html'), 'utf8');
const css = fs.readFileSync(STYLES, 'utf8');

/* ---- 1. the page ---- */
const version = plumbVersion(html);
const head = html.slice(0, html.indexOf('</head>'));
t('plumb.html has no <style> block', !/<style[\s>]/.test(head));
t('plumb.html links plumb.css once, with its own release number', (html.match(/href="plumb\.css/g) || []).length === 1 && !!version && stylesVersion(html) === version, stylesVersion(html) + ' in a page at ' + version);

/* ---- 2 and 3. the tokens ---- */
const SCREENS = ['#overview', 'body.own', 'body.shell', '#login', '#installGate', '#guestScrim'];
/* [{sel: [selectors], tokens: [[name, value]]}] for every rule that sets a token */
function tokenRules(sheet) {
  const out = [];
  for (const m of sheet.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const tokens = [...m[2].matchAll(/(--[\w-]+)\s*:\s*(url\("[^"]*"\)|[^;]+)/g)].map((d) => [d[1], d[2].replace(/\s+/g, ' ').trim()]);
    if (tokens.length) out.push({ sel: m[1].split(',').map((s) => s.trim()), tokens });
  }
  return out;
}
/* what is wrong with a sheet's tokens, in words; empty when nothing is */
function tokenProblems(sheet) {
  const bad = [];
  const rules = tokenRules(sheet);
  const roots = (sheet.replace(/\/\*[\s\S]*?\*\//g, '').match(/:root\b/g) || []).length;
  if (roots !== 1) bad.push(roots + ' :root blocks, there must be one');
  const root = {};
  rules.filter((r) => r.sel.includes(':root')).forEach((r) => r.tokens.forEach(([k, v]) => { if (k in root) bad.push(k + ' is set twice in :root'); root[k] = v; }));
  const said = {};
  rules.forEach((r) => {
    const base = r.sel.map((s) => s.replace(/^html\[data-ts="(l|xl)"\] /, ''));
    if (!base.some((s) => SCREENS.includes(s))) return;
    const step = (/^html\[data-ts="(l|xl)"\]/.exec(r.sel[0]) || [])[1] || '';
    r.tokens.forEach(([k, v]) => {
      if (!step && root[k] === v) bad.push(r.sel.join(',') + ' repeats ' + k + ':' + v + ' from :root');
      const key = step + ' ' + k + ':' + v;
      if (said[key]) bad.push(k + ':' + v + ' is set for ' + said[key] + ' and again for ' + r.sel.join(','));
      said[key] = r.sel.join(',');
    });
  });
  return bad;
}
const problems = tokenProblems(css);
t('one :root, and no screen repeats a shared value', problems.length === 0, problems.join(' | '));
const root = Object.fromEntries((tokenRules(css).find((r) => r.sel.includes(':root')) || { tokens: [] }).tokens);
t('corners are the ones the app has always shown: 16px cards, 10px small, 24px large, 12px buttons', root['--r'] === '16px' && root['--r-sm'] === '10px' && root['--r-lg'] === '24px' && root['--r-btn'] === '12px', JSON.stringify([root['--r'], root['--r-sm'], root['--r-lg'], root['--r-btn']]));
SCREENS.forEach((s) => t(s + ' takes the shared screen palette', tokenRules(css).some((r) => r.sel.includes(s) && SCREENS.every((x) => r.sel.includes(x)) && r.tokens.some(([k, v]) => k === '--paper' && v === '#EDE8DD'))));
/* the check itself, on small made-up sheets (the first is how the app was) */
t('bites: two :root blocks that disagree', tokenProblems(':root{--r:18px;}\n.a{color:red}\n:root{--r:16px;}').length === 2);
t('bites: a :root inside a media rule', tokenProblems(':root{--r:16px;}\n@media (display-mode:standalone){:root{--top:4px;}}').length === 1);
t('bites: a screen that repeats a :root value', tokenProblems(':root{--tap:48px;}\n#guestScrim{--tap:48px;}').length === 1);
t('bites: the palette copied from one screen to another', tokenProblems(':root{--paper:#F2EEE6;}\n#login{--paper:#EDE8DD;}\n#overview{--paper:#EDE8DD;}').length === 1);
t('passes: one :root and one shared rule', tokenProblems(':root{--paper:#F2EEE6;}\n#login,#overview{--paper:#EDE8DD;}\n#overview{--ov-addr:21px;}').length === 0);

/* ---- 4. the worker ---- */
const ORIGIN = 'https://siteplumb.com';
const page = (u) => new URL(u, ORIGIN + '/app/').href;
/* the real sw.js with a pretend network and a pretend cache. saved: {address: body}. net: address -> response, a thrown error or a promise */
function worker(saved, net) {
  const on = {}; const store = new Map(Object.entries(saved || {}).map(([k, v]) => [page(k), v])); const added = [];
  const res = (body, status) => ({ body, status: status || 200, ok: !status || status < 400, clone() { return this; } });
  const cache = { addAll: async (l) => { added.push(...l); }, add: async () => {}, put: async (q, r) => { store.set(q.url, r.body); } };
  const strip = (u) => u.split('?')[0];
  const ctx = { URL, console: { log() {}, warn() {}, error() {} }, Response: { error: () => res('network error', 599) }, importScripts() { throw new Error('no signal'); },
    setTimeout: (f) => setImmediate(f), location: { origin: ORIGIN },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true,
      match: async (q, o) => { const u = page(q.url || q); if (store.has(u)) return res(store.get(u)); if (o && o.ignoreSearch) for (const [k, v] of store) if (strip(k) === strip(u)) return res(v); return undefined; } },
    fetch: async (q) => net(q.url, res) };
  ctx.self = { location: ctx.location, addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, clients: { claim() {} }, registration: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(APP, 'sw.js'), 'utf8'), ctx);
  return { store,
    install: async () => { let p; on.install({ waitUntil: (x) => { p = x; } }); await p; return added; },
    get: async (u) => { let p; on.fetch({ request: { url: page(u), method: 'GET', mode: 'no-cors' }, respondWith: (x) => { p = x; } }); const r = await p.catch((e) => res('network error: ' + e.message, 599)); await new Promise((d) => setImmediate(d)); return r; } };
}
const offline = () => { throw new Error('no signal'); };
const NOW = (/href="(plumb\.css[^"]*)"/.exec(html) || [])[1] || 'plumb.css';
(async () => {
  const list = await worker({}, offline).install();
  t('the worker saves the exact address the page asks for', list.includes(NOW) && list.includes('index.html'), NOW + ' in ' + list.join(' '));

  let w = worker({ [NOW]: 'new styles', 'plumb.css?v=1.0.0': 'old styles' }, offline);
  t('no signal: the page gets its own saved styles', (await w.get(NOW)).body === 'new styles');

  w = worker({ 'plumb.css?v=1.0.0': 'old styles', 'index.html': 'the page' }, (u, res) => res('new styles'));
  t('a new page never gets the last release styles when there is signal', (await w.get(NOW)).body === 'new styles');
  t('and the new styles are kept for the next open with no signal', w.store.get(page(NOW)) === 'new styles');

  w = worker({ 'plumb.css?v=1.0.0': 'old styles', 'index.html': 'the page' }, offline);
  t('the signal drops between the page and its styles: the last saved styles, not a bare page', (await w.get(NOW)).body === 'old styles');

  w = worker({ 'plumb.css?v=1.0.0': 'old styles' }, () => new Promise(() => {}));
  t('the signal is stuck: the last saved styles, not a blank page', (await w.get(NOW)).body === 'old styles');

  w = worker({ 'plumb.css?v=1.0.0': 'old styles' }, (u, res) => res('not found', 404));
  t('a 404 while a release goes out: the last saved styles', (await w.get(NOW)).body === 'old styles');
  t('and the 404 is not kept', !w.store.has(page(NOW)));

  w = worker({ 'index.html': 'the page' }, offline);
  t('nothing saved and no signal: a plain failure, never index.html as styles', (await w.get(NOW)).status === 599);

  /* ---- 5. the tests see the styled page ---- */
  const styled = pageSource();
  const names = [...css.matchAll(/^\/\* @block ([\w-]+) \*\/$/gm)].map((m) => m[1]);
  t('the seven blocks are named, in order', names.join() === 'base,ui-system,shellScope,entryScope,gateScope,guestScope,rowStack', names.join());
  const back = [...styled.matchAll(/<style(?: id="([\w-]+)")?>\n([\s\S]*?)<\/style>/g)];
  t('pageSource puts every block back, and loses no line', back.map((m) => m[1] || 'base').join() === names.join() && back.map((m) => '/* @block ' + (m[1] || 'base') + ' */\n' + m[2]).join('') === css.slice(css.indexOf('/* @block base */')));
  t('pageSource leaves the rest of the page alone', styled.replace(/<style[\s\S]*<\/style>/, () => '<link rel="stylesheet" href="' + NOW + '">') === html);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appcss-'));
  const put = (f, s) => { fs.writeFileSync(path.join(tmp, f), s); return path.join(tmp, f); };
  t('a planted copy of the page elsewhere still gets the app styles', pageSource(put('x.html', html)) === styled);
  t('an old page with its own styles is read as it is', pageSource(put('old.html', '<style>a{}</style>')) === '<style>a{}</style>');
  let threw = ''; try { pageSource(put('bare.html', '<p>no styles</p>')); } catch (e) { threw = e.message; }
  t('a page with no styles at all stops the test', /neither links/.test(threw), threw);
  fs.rmSync(tmp, { recursive: true, force: true });
  t('the test servers send the styles as styles', contentType('plumb.css') === 'text/css' && contentType('sw.js') === 'text/javascript' && contentType('plumb.html') === 'text/html');

  if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
  console.log('\nall app style checks passed');
})().catch((e) => { console.log('FAIL the checks did not finish: ' + (e && e.stack)); process.exit(1); });
