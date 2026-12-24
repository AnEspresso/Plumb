#!/usr/bin/env node
/* The home page (index.html) says only what the app does today, and keeps what the old page carried (#490).
 *
 * Why: the picked concept listed "change orders, signed on the phone" while the app keeps them behind a switch that starts off, and
 * said a project manager never sees job costs while the default role does. A concept is a drawing; the live page is a promise.
 * Each claim below is read from the app source, so when the app changes, this test asks for the page to change with it.
 *
 * Run: node scripts/harness-tests/homePage.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const HTML = read('index.html'), APP = read('app/plumb.js');
const TEXT = HTML.replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>/g, ''); /* scripts stay: the record under the drawing is written by one */

/* claims, each tied to the line of the app that makes it true */
const starts = /const PaperTrail=\{on:(true|false)/.exec(APP);
t('the change order switch is still where this test looks for it (app/plumb.js PaperTrail.on)', !!starts);
const sellsCo = (html) => /change[\s-]+orders?/i.test(html);
t('no change orders on the page while the app starts with them off', !!starts && (starts[1] === 'true' || !sellsCo(TEXT)));
t('that rule catches the line the concept had', sellsCo('<li>Change orders with the new amount, signed on the phone</li>'));

const pm = /\n\s*pm:\{([^}]*)\}/.exec(APP);
const gate = (k) => !!pm && new RegExp('\\b' + k + ':1').test(pm[1]);
const pmCell = (row) => { const m = new RegExp('<th scope="row">' + row + '</th>(?:(?!</tr>)[\\s\\S])*?<td class="(y|no)" data-r="Project manager">').exec(HTML); return m && m[1]; };
t('the project manager role is still where this test looks for it (ROLE_MACROS.pm)', !!pm);
t('"Budget and job costs" says what a project manager sees by default', pmCell('Budget and job costs') === (gate('moneyJob') ? 'y' : 'no'), 'page: ' + pmCell('Budget and job costs') + ', app moneyJob: ' + gate('moneyJob'));
t('"Invoices" says what a project manager sees by default', pmCell('Invoices') === (gate('moneyCo') ? 'y' : 'no'), 'page: ' + pmCell('Invoices') + ', app moneyCo: ' + gate('moneyCo'));

const price = /The price is (\$\d+ a month per builder)/.exec(read('app/terms.html'));
t('the price is the one in the Terms', !!price && TEXT.includes(price[1]), price && price[1]);
t('the first house is free, as in the Terms', /first house is free/.test(read('app/terms.html')) && /first house is free/.test(TEXT));
t('no "fewer fights" wording', !/fewer\s+(fights|redos)/i.test(HTML));

/* what the old page carried */
const HEAD = HTML.slice(0, HTML.indexOf('</head>'));
t('search engines may list the page', !/noindex/i.test(HEAD));
['rel="canonical" href="https://siteplumb.com/"', 'rel="icon" href="icon-192.png"', 'rel="apple-touch-icon" href="apple-touch-icon.png"', 'name="theme-color"', 'name="description"',
  'property="og:title"', 'property="og:description"', 'property="og:url"', 'property="og:image"', 'name="twitter:card"', 'name="twitter:title"'].forEach((tag) => t('head keeps ' + tag, HEAD.includes(tag)));
const boot = HEAD.indexOf("location.replace('/app/')"), firstSheet = HEAD.search(/<link[^>]+stylesheet|<style/);
t('an installed copy still goes to the app before anything is painted', boot > 0 && boot < firstSheet && /display-mode: standalone/.test(HEAD));
t('email links (password reset, verify) still go to the app', /oobCode/.test(HEAD) && HEAD.includes("location.replace('/app/'+location.search+location.hash)"));
t('a ?ref= tag is still remembered', /plumb\.ref/.test(HEAD));

/* links: the ones the page must have, and every one of them opens a file the site build serves */
const hrefs = [...TEXT.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)].map((m) => m[1]);
['/app/?demo=1', '/app/', '/homeowners.html', '/switch.html', '/pitch-a.html', '/app/privacy.html', '/app/terms.html', 'mailto:hello@siteplumb.com?subject=Zoom%20onboarding'].forEach((h) => t('links to ' + h, hrefs.includes(h)));
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'homePage-')), '_site');
const b = spawnSync('bash', [path.join(ROOT, 'scripts', 'build-site.sh'), out], { cwd: ROOT, encoding: 'utf8' });
t('the site build succeeds', b.status === 0, b.stdout + b.stderr);
const dead = hrefs.filter((h) => !/^mailto:/.test(h)).filter((h) => {
  if (h.startsWith('#')) return !HTML.includes('id="' + h.slice(1) + '"');
  const p = h.split(/[?#]/)[0];
  return !p.startsWith('/') || !fs.existsSync(path.join(out, p.endsWith('/') ? p + 'index.html' : p));
});
t('every link on the page opens something the site serves', dead.length === 0, dead.join(' '));
t('the concepts stay out of the public site', !fs.existsSync(path.join(out, 'concepts')) && !/concepts\//.test(TEXT));
fs.rmSync(path.dirname(out), { recursive: true, force: true });

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall home page checks passed');
