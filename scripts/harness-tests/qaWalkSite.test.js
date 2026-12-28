#!/usr/bin/env node
/* The engines walk (app/qa-walk.js) still finds the website parts it measures (#496).
 *
 * Why: #491 replaced the home page and changed no file under app/, so QA (the only place the walk runs) never ran on it. The walk
 * still looked for the old header (header.nav .nav-cta, #nav) and hero (.b-hero), got null and crashed, and the next app PR (#496)
 * went red for a change it did not make. This test runs in the guard on every pull request, website-only ones included, and reads
 * the selectors from qa-walk.js itself, so a home page change that drops one fails here first.
 *
 * No jsdom: the guard job runs every harness test with plain node and no npm ci, so a devDependency is not there
 * (#498 failed with "Cannot find module 'jsdom'"). The page is read with the small parser below, which knows only
 * what SITE needs (tag, .class, #id, descendant and > child). A selector outside that fails here, never passes quietly.
 *
 * Run: node scripts/harness-tests/qaWalkSite.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* ── a small HTML reader: enough of the DOM for SITE, with node built-ins only ── */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === '#') return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[k];
});
function parseHtml(html) {
  const root = { tag: null, attrs: {}, children: [], parent: null };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>|[^<]+|</g;
  let m;
  while ((m = TOKEN.exec(html))) {
    if (m[1]) { /* a closing tag closes up to its open element, and is ignored when none is open */
      const tag = m[1].toLowerCase();
      const at = stack.map((n) => n.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
    } else if (m[2]) {
      const el = { tag: m[2].toLowerCase(), attrs: {}, children: [], parent: top() };
      for (const a of m[3].matchAll(/([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g)) {
        el.attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      }
      top().children.push(el);
      if (RAW.has(el.tag)) { /* script and style text is not markup */
        const end = html.toLowerCase().indexOf('</' + el.tag, TOKEN.lastIndex);
        const stop = end < 0 ? html.length : end;
        el.children.push({ text: decode(html.slice(TOKEN.lastIndex, stop)), parent: el });
        TOKEN.lastIndex = stop;
        stack.push(el);
      } else if (!VOID.has(el.tag) && !m[4]) stack.push(el);
    } else if (m[0][0] !== '<' || m[0] === '<') top().children.push({ text: decode(m[0]), parent: top() });
  }
  return root;
}
const elements = (n, out = []) => { for (const c of n.children || []) if (c.tag) { out.push(c); elements(c, out); } return out; };
const textOf = (n) => (n.tag ? n.children.map(textOf).join('') : n.text || '');
/* 'body > header .mast a.btn' -> [{tag,ids,classes,comb}], comb is how it joins the part before it */
function parseSelector(sel) {
  const parts = [];
  const re = /\s*(>)?\s*(\*|[a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)/y;
  let pos = 0;
  const src = String(sel).trim();
  while (pos < src.length) {
    re.lastIndex = pos;
    const m = re.exec(src);
    if (!m || m[0].length === 0 || (!m[2] && !m[3])) throw new Error('selector not understood by this test: ' + sel);
    if (m[1] && !parts.length) throw new Error('selector starts with a combinator: ' + sel);
    parts.push({ tag: m[2] && m[2] !== '*' ? m[2].toLowerCase() : null, ids: [...m[3].matchAll(/#([\w-]+)/g)].map((x) => x[1]),
      classes: [...m[3].matchAll(/\.([\w-]+)/g)].map((x) => x[1]), comb: m[1] ? '>' : ' ' });
    pos = re.lastIndex;
  }
  if (!parts.length) throw new Error('empty selector');
  return parts;
}
const hits = (el, p) => {
  const cls = (el.attrs.class || '').split(/\s+/);
  return (!p.tag || el.tag === p.tag) && p.ids.every((id) => el.attrs.id === id) && p.classes.every((c) => cls.includes(c));
};
function matches(el, parts, i = parts.length - 1) {
  if (!el || !el.tag || !hits(el, parts[i])) return false;
  if (i === 0) return true;
  if (parts[i].comb === '>') return matches(el.parent, parts, i - 1);
  for (let a = el.parent; a && a.tag; a = a.parent) if (matches(a, parts, i - 1)) return true;
  return false;
}
const queryAll = (scope, sel) => { const parts = parseSelector(sel); return elements(scope).filter((el) => matches(el, parts)); };
const closest = (el, sel) => { const parts = parseSelector(sel); for (let a = el; a && a.tag; a = a.parent) if (matches(a, parts)) return a; return null; };

/* the reader itself, on a page where child and descendant give different answers */
{
  const f = parseHtml('<!doctype html><html><body><script>var s="<header>";</script><header id="h"><div class="mast x"><a class="btn" href="/a?b=1&amp;c=2"><span>A</span><br><span>B&nbsp;C</span></a></div></header>'
    + '<section><header><a class="btn">no</a></header></section><img src="x"><p>t</p></body></html>');
  t('reader: body > header finds only the top header', queryAll(f, 'body > header').length === 1 && queryAll(f, 'header').length === 2);
  t('reader: descendant and compound class match', queryAll(f, 'body > header .mast a.btn').length === 1 && queryAll(f, 'header a.btn').length === 2);
  t('reader: #id, closest and text', (() => { const a = queryAll(f, '#h a.btn')[0];
    return !!a && closest(a, 'body > header') === queryAll(f, '#h')[0] && queryAll(a, 'span').map(textOf).join('|') === 'A|B C' && a.attrs.href === '/a?b=1&c=2'; })());
  t('reader: script text is not markup, void tags do not swallow what follows', queryAll(f, 'body > p').length === 1 && queryAll(f, 'script header').length === 0);
  let threw = false; try { queryAll(f, 'a[href]'); } catch (e) { threw = true; }
  t('reader: a selector it does not understand fails loudly', threw);
}

const { SITE } = require(path.join(ROOT, 'app', 'qa-walk.js'));
t('qa-walk.js names the website parts it measures (SITE)', !!SITE && typeof SITE === 'object');
if (!SITE) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }

const doc = parseHtml(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
const found = (sel) => { try { return queryAll(doc, sel); } catch (e) { return e; } };
['header', 'cta', 'signIn', 'heroBtn', 'heroExample'].forEach((k) => {
  const r = typeof SITE[k] === 'string' ? found(SITE[k]) : new Error('not a selector');
  t('index.html has exactly one ' + k + ' (' + SITE[k] + ')', Array.isArray(r) && r.length === 1, Array.isArray(r) ? r.length + ' found' : r.message);
});
const first = (sel) => { const r = typeof sel === 'string' ? found(sel) : null; return Array.isArray(r) ? r[0] || null : null; };

const cta = first(SITE.cta);
const words = cta ? queryAll(cta, 'span').map((s) => textOf(s).trim()) : [];
t('the header button carries the phone words "' + SITE.ctaPhone + '"', words.includes(SITE.ctaPhone), JSON.stringify(words));
t('the header button carries the desktop words "' + SITE.ctaDesk + '"', words.includes(SITE.ctaDesk), JSON.stringify(words));
t('the header button sits inside the header', !!cta && typeof SITE.header === 'string' && !!closest(cta, SITE.header));
const hero = first(SITE.heroBtn);
t('the hero main button reads "' + SITE.heroLabel + '"', !!hero && textOf(hero).trim() === SITE.heroLabel, hero ? textOf(hero).trim() : 'missing');
/* #691: one clear way to start. The free-house button goes straight to the create-account form, the example sits beside it */
t('the hero main button goes to the create-account form', !!hero && hero.attrs.href === '/app/?start=1', hero ? hero.attrs.href : 'missing');
const eg = first(SITE.heroExample);
t('the example button beside it reads "' + SITE.heroExampleLabel + '" and opens the example build',
  !!eg && textOf(eg).trim() === SITE.heroExampleLabel && eg.attrs.href === '/app/?demo=1', eg ? textOf(eg).trim() + ' ' + eg.attrs.href : 'missing');

/* the walk must read the page only through SITE, or this test would not see what it measures */
const WALK = fs.readFileSync(path.join(ROOT, 'app', 'qa-walk.js'), 'utf8');
const s12 = WALK.slice(WALK.indexOf('/* ── S12: the website ── */'), WALK.indexOf('/* ── S17: sign-in on a desktop ── */'));
t('the S12 website block is where this test looks for it', s12.length > 0);
const literal = [...s12.matchAll(/document\.(?:querySelector(?:All)?|getElementById)\(\s*(['"`])/g)].length;
t('the S12 website block finds the page parts only through SITE, never a literal selector', s12.length > 0 && literal === 0, literal + ' literal selector(s)');

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall qa-walk website checks passed');
