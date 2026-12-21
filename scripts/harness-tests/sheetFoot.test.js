#!/usr/bin/env node
/* S5 (visual audit 2026-12-20): every pmodal-scrim sheet in app/plumb.html ends with a .sheet-foot (a 48px Done, Cancel or
 * the sheet's own action), so no sheet closes only by the grip or a tap on the dim area. Your plan (#bpScrim), QuickBooks
 * (#qbScrim) and Subscribe (#bsScrim) had none. This is the static check that fails a new sheet shipped without one.
 *
 * A sheet that carries its own choice buttons in the body (a sign-in or first-run choice, not a Done sheet) is listed in
 * OWN_CHOICES with its reason. A listed sheet that gains a foot, or goes away, fails here until the list is trimmed, so
 * the list can only shrink. Pure Node, no network. Run: node scripts/harness-tests/sheetFoot.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

const OWN_CHOICES = {
  pwResetScrim: 'password reset: its own Cancel and Save buttons sit in the body, shown one row at a time',
  demoIntroScrim: 'example build welcome: three choice buttons in the body, no Done',
  exitDemoScrim: 'leaving the example build: three choice buttons in the body, no Done',
  startScrim: 'first-run welcome: the body is drawn by code with its own buttons',
  welcomeScrim: 'new workspace welcome: three choice buttons in the body, no Done',
};

/* The scrims in the markup that have no .sheet-foot inside their own div (matched by counting the divs, so a foot on the
 * next sheet never counts for this one). */
function scrimsWithoutFoot(html) {
  const out = [];
  const re = /<div class="[^"]*\bpmodal-scrim\b[^"]*"[^>]*\bid="(\w+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = /<\/?div\b/g;
    tag.lastIndex = m.index;
    let depth = 0, end = html.length, x;
    while ((x = tag.exec(html))) {
      depth += x[0] === '</div' ? -1 : 1;
      if (depth === 0) { end = x.index; break; }
    }
    if (!/\bsheet-foot\b/.test(html.slice(m.index, end))) out.push(m[1]);
  }
  return out;
}

/* the check itself, on small made-up pages */
const withFoot = '<div class="pmodal-scrim sheet-scrim" id="aScrim"><div class="pmodal"><div class="sheet-body"></div><div class="leave-bar sheet-foot"></div></div></div>';
const noFoot = '<div class="pmodal-scrim sheet-scrim" id="bScrim"><div class="pmodal"><div class="sheet-body"></div></div></div>';
t('a sheet with a foot passes', scrimsWithoutFoot(withFoot).length === 0);
t('a sheet without a foot is found', scrimsWithoutFoot(noFoot).join() === 'bScrim');
t('a foot on the next sheet does not count', scrimsWithoutFoot(noFoot + withFoot).join() === 'bScrim');
t('a foot on the sheet before does not count', scrimsWithoutFoot(withFoot + noFoot).join() === 'bScrim');

const html = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'plumb.html'), 'utf8');
const missing = scrimsWithoutFoot(html);
t('the sheets are found in app/plumb.html', (html.match(/\bpmodal-scrim\b[^>]*\bid="/g) || []).length > 50);
['bpScrim', 'qbScrim', 'bsScrim'].forEach((id) => t(id + ' has a .sheet-foot', html.includes('id="' + id + '"') && !missing.includes(id)));
const bad = missing.filter((id) => !OWN_CHOICES[id]);
t('every pmodal-scrim has a .sheet-foot', bad.length === 0, 'no .sheet-foot on: ' + bad.join(', '));
const stale = Object.keys(OWN_CHOICES).filter((id) => !missing.includes(id));
t('every OWN_CHOICES entry still lacks a foot (trim the list)', stale.length === 0, 'now fine or gone: ' + stale.join(', '));

process.exit(fails ? 1 : 0);
