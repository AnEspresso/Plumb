#!/usr/bin/env node
/* F13: the Content Security Policy in app/plumb.html, app/p.html and app/h.html (defense in depth against an injected script,
 * object or data leak to a host we do not use). Plain Node, no network. Run: node scripts/harness-tests/csp.test.js
 *
 * What it holds:
 *  - each page has one CSP meta tag, placed before the first script or link so it covers the whole page;
 *  - default-src 'self', object-src 'none', base-uri 'self'; frame-ancestors is NOT in a meta tag (browsers ignore it there);
 *  - no * in script-src or connect-src (and no bare https: or http: scheme that works the same way);
 *  - every https origin the page names is either allowed by the policy or listed below as a plain link a person taps
 *    (opened in a new tab, never loaded by the page). A new origin fails here until someone decides which it is.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { pageSource } = require('../../app/appfile.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const APP = path.join(__dirname, '..', '..', 'app');
const PAGES = ['plumb.html', 'p.html', 'h.html'];
/* The app page is read with its code (app/plumb.js) back in it, or the hosts the code calls would not be seen at all. */
const read = (name) => (name === 'plumb.html' ? pageSource() : fs.readFileSync(path.join(APP, name), 'utf8'));

/* Origins that appear in the pages only as links a person taps (window.open, an anchor, or text). The page never
 * loads or calls them, so the policy does not list them. Keep this short and give a reason for each. */
const TAP_ONLY = {
  'siteplumb.com': 'our own site: share links, terms and privacy links',
  'bsaonline.com': 'sample permit portal link in the demo house',
  'www.accessmygov.com': 'sample permit portal link in the demo house',
  'maps.apple.com': 'Directions link on iPhone',
  'calendar.google.com': 'Add to calendar link',
  'checkout.stripe.com': 'the page checks the address Stripe sends back, then opens it in a new tab',
  'billing.stripe.com': 'the page checks the address Stripe sends back, then opens it in a new tab',
};

function cspOf(html) {
  const tags = html.match(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/gi) || [];
  if (tags.length !== 1) return { count: tags.length, tag: tags[0] || '', dir: {} };
  const m = tags[0].match(/content="([^"]*)"/i);
  const dir = {};
  String(m ? m[1] : '').split(';').map(s => s.trim()).filter(Boolean).forEach(d => {
    const parts = d.split(/\s+/);
    dir[parts[0].toLowerCase()] = parts.slice(1);
  });
  return { count: 1, tag: tags[0], dir };
}

/* every directive's host sources, as "scheme://host[:port]" */
function allowedOrigins(dir) {
  const out = new Set();
  Object.keys(dir).forEach(k => dir[k].forEach(v => { if (/^https?:\/\/[^*]+$/.test(v)) out.add(v.replace(/\/$/, '')); }));
  return out;
}

function namedOrigins(html) {
  const out = new Set();
  const re = /\bhttps:\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?::\d+)?/gi;
  let m;
  while ((m = re.exec(html))) out.add(m[1].toLowerCase());
  return out;
}

/* Returns the list of problems for one page's html (empty when it is fine). */
function problems(html) {
  const bad = [];
  const c = cspOf(html);
  if (c.count !== 1) return ['expected exactly one CSP meta tag, found ' + c.count];
  const d = c.dir;
    if (!(d['default-src'] && d['default-src'].length === 1 && d['default-src'][0] === "'self'")) bad.push("default-src must be exactly 'self'");
  if (!(d['object-src'] && d['object-src'].length === 1 && d['object-src'][0] === "'none'")) bad.push("object-src 'none' missing");
  if (!(d['base-uri'] && d['base-uri'].length === 1 && d['base-uri'][0] === "'self'")) bad.push("base-uri 'self' missing");
  if ('frame-ancestors' in d || /frame-ancestors/i.test(c.tag)) bad.push('frame-ancestors must not be in a meta tag');
  ['script-src', 'connect-src'].forEach(k => {
    if (!d[k]) { bad.push(k + ' missing'); return; }
    d[k].forEach(v => { if (v.indexOf('*') >= 0 || /^(https?|wss?):$/i.test(v)) bad.push(k + ' has a wildcard source: ' + v); });
  });
  ['img-src', 'font-src', 'style-src', 'frame-src', 'worker-src', 'manifest-src'].forEach(k => { if (!d[k]) bad.push(k + ' missing'); });
  /* the tag has to come before the first script or stylesheet link, or it protects nothing above it */
  const at = html.indexOf(c.tag);
  const first = html.search(/<script\b|<link\b[^>]*rel=["']stylesheet|<style\b/i);
  if (first >= 0 && at > first) bad.push('CSP meta tag must come before the first script, style or stylesheet link');
  const ok = new Set(Array.from(allowedOrigins(d)).map(o => o.replace(/^https?:\/\//, '').replace(/:\d+$/, '')));
  namedOrigins(html).forEach(h => {
    if (!ok.has(h) && !TAP_ONLY[h]) bad.push('https://' + h + ' is named in the page but the policy does not allow it (add it to the policy, or to TAP_ONLY here if it is only a tapped link)');
  });
  return bad;
}

PAGES.forEach(name => {
  const html = read(name);
  const bad = problems(html);
  t(name + ' has a complete, safe CSP and covers every https origin it names', bad.length === 0, bad.join('\n       '));
  const c = cspOf(html);
  t(name + ' keeps unsafe-inline for scripts (inline handlers still work)', (c.dir['script-src'] || []).indexOf("'unsafe-inline'") >= 0);
  t(name + ' policy lists no origin it does not need (every allowed https host is named in the page or on the Firebase list)', (() => {
    const FIREBASE_RUNTIME = new Set(['firestore.googleapis.com', 'firebasestorage.googleapis.com', 'identitytoolkit.googleapis.com', 'securetoken.googleapis.com',
      'firebaseinstallations.googleapis.com', 'fcmregistrations.googleapis.com', 'fcm.googleapis.com', 'content-firebaseappcheck.googleapis.com', 'apis.google.com',
      'www.google.com', 'www.gstatic.com', 'plumb-467a0.firebaseapp.com', 'tessdata.projectnaptha.com', 'logo.clearbit.com']);
    const named = namedOrigins(html);
    const extra = Array.from(allowedOrigins(c.dir)).map(o => o.replace(/^https?:\/\//, '')).filter(h => !/^127\.0\.0\.1/.test(h) && !named.has(h) && !FIREBASE_RUNTIME.has(h));
    return extra.length === 0 || (console.log('       unused: ' + extra.join(', ')), false);
  })());
});

/* The p.html policy is the tighter one: it must not allow anything plumb.html needs only for the builder app. */
{
  const p = cspOf(fs.readFileSync(path.join(APP, 'p.html'), 'utf8')).dir;
  const pl = cspOf(fs.readFileSync(path.join(APP, 'plumb.html'), 'utf8')).dir;
  const all = d => [].concat(...Object.keys(d).map(k => d[k]));
  const onlyPlumb = ['https://cdn.jsdelivr.net', 'https://r.jina.ai', 'https://api.allorigins.win', 'https://maps.googleapis.com', 'http://127.0.0.1:8088'];
  t('p.html allows none of the builder-only hosts', onlyPlumb.every(o => all(p).indexOf(o) < 0 && all(pl).indexOf(o) >= 0));
  t("p.html has no unsafe-eval (plumb.html needs it for one house tap)", (p['script-src'] || []).indexOf("'unsafe-eval'") < 0);
}

/* Prove the checker itself bites: each of these broken pages must be reported. */
{
  const good = read('plumb.html');
  const tag = cspOf(good).tag;
  const swap = (from, to) => good.replace(tag, tag.split(from).join(to));
  const cases = [
    ['no CSP at all', good.replace(tag, '')],
    ['frame-ancestors in meta', swap("object-src 'none'", "object-src 'none'; frame-ancestors 'none'")],
    ['object-src not none', swap("object-src 'none'", "object-src 'self'")],
    ['base-uri missing', swap("; base-uri 'self'", '')],
    ['default-src open', swap("default-src 'self'", "default-src 'self' https:")],
    ['script-src wildcard', swap("script-src 'self'", "script-src * 'self'")],
    ['connect-src wildcard host', swap("connect-src 'self'", "connect-src 'self' https://*.example.com")],
    ['a host the page loads is dropped', swap(' https://fonts.googleapis.com', '')],
    ['the Firebase script host is dropped', swap(' https://www.gstatic.com', '')],
    ['the cloud functions host is dropped', swap(' https://us-central1-plumb-467a0.cloudfunctions.net', '')],
    ['tag moved after the first stylesheet', good.replace(tag, '').replace(/<link\b[^>]*rel="stylesheet">/, (l) => l + tag)],
  ];
  cases.forEach(([label, html]) => t('checker rejects: ' + label, problems(html).length > 0));
}

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall CSP checks passed');
