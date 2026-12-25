#!/usr/bin/env node
/* "Back to the website" from the example build must leave the installed home-screen app on the website (#532).
 *
 * Why: exitDemoToSite() went to "/", and the early script in index.html sends every standalone launch at "/" to "/app/",
 * so on a phone the button seemed to do nothing. The exit now goes to "/?site=1", which index.html leaves alone.
 * A plain home-screen launch at "/" must still go to "/app/" before first paint.
 *
 * Run: node scripts/harness-tests/exitDemoToSite.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const HTML = read('index.html'), APP = read('app/plumb.js');
const early = /<script>([\s\S]*?)<\/script>/.exec(HTML.slice(0, HTML.indexOf('<meta name="viewport"')));
t('the early redirect script is still at the top of index.html', !!early);

function land(search, standalone) {
  const calls = [];
  const win = {
    location: { search, hash: '', replace: (u) => calls.push(u) },
    matchMedia: () => ({ matches: standalone }),
    navigator: { standalone: false },
    localStorage: { setItem() {}, getItem() { return null; }, removeItem() {} },
  };
  win.window = win;
  vm.runInNewContext(early ? early[1] : '', Object.assign(win, { URLSearchParams, location: win.location }));
  return calls;
}
t('a home-screen launch at / goes to /app/', land('', true).join() === '/app/');
t('the website exit at /?site=1 stays on the website in the home-screen app', land('?site=1', true).length === 0);
t('a password reset link still goes to /app/ even with site=1', land('?site=1&mode=resetPassword&oobCode=abc', true).length === 1);

const m = /function exitDemoToSite\(\)\{[\s\S]*?location\.href='[^']*';\}/.exec(APP);
t('exitDemoToSite is where this test looks for it', !!m);
const log = { tour: 0, removed: [], href: null };
const el = { classList: { remove() {} } };
const ctx = {
  document: { getElementById: () => el },
  localStorage: { removeItem: (k) => log.removed.push(k) },
  sessionStorage: { removeItem: (k) => log.removed.push(k) },
  endGrandTour: (x) => { log.tour += x === true ? 1 : 0; },
  location: {},
};
vm.runInNewContext((m ? m[0] : '') + ';exitDemoToSite();', ctx);
t('exitDemoToSite goes to /?site=1', ctx.location.href === '/?site=1', String(ctx.location.href));
t('exitDemoToSite ends an active tour', log.tour === 1);
t('exitDemoToSite clears the demo session keys', ['plumbSuspend', 'plumbTourOffered', 'plumbDemoLive'].every((k) => log.removed.includes(k)));

process.exit(fails ? 1 : 0);
