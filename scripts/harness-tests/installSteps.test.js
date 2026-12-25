#!/usr/bin/env node
/* #534: the Add to Home Screen steps must match the Safari the person is holding. On iOS 27 Compact the install
 * screen told Peter to tap a ⋯ button that is not there. This runs the real #installGate markup and the real
 * detection, gate and sheet functions from app/plumb.js under each phone's user agent.
 * Pure Node and jsdom, no network. Run: node scripts/harness-tests/installSteps.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..', '..', 'app');
const html = fs.readFileSync(path.join(APP, 'plumb.html'), 'utf8');
const lines = fs.readFileSync(path.join(APP, 'plumb.js'), 'utf8').split('\n');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

/* every install helper, gate and sheet function, cut from the app as written */
const WANT = /^(async )?function (ios[A-Za-z0-9]*|isIOSdevice|isIPad|isSafariBrowser|isInAppBrowser|isMacSafari|isDesktopFirefox|isSamsungBrowser|isAndroid|isStandalone|isStandalonePWA|isCoarseMobile|maybeInstallGate|openInstall)\(/;
let code = '';
for (let i = 0; i < lines.length; i++) {
  if (WANT.test(lines[i])) {
    const open = (s) => (s.match(/\{/g) || []).length - (s.match(/\}/g) || []).length;
    if (open(lines[i]) === 0) { code += lines[i] + '\n'; continue; }
    while (i < lines.length && lines[i] !== '}') code += lines[i++] + '\n';
    code += '}\n';
  } else if (/^const _[A-Za-z]+SVG=/.test(lines[i])) code += lines[i] + '\n';
}

const gateStart = html.indexOf('<div class="install-gate" id="installGate">');
const gate = html.slice(gateStart, html.indexOf('id="schedScrim"'));

function load(ua, platform, touch) {
  const dom = new JSDOM('<body>' + gate + '"></div><div id="installScrim"><div id="installBody"></div></div></body>', { runScripts: 'outside-only', url: 'https://siteplumb.com/app/' });
  const w = dom.window;
  const nav = w.navigator;
  Object.defineProperty(nav, 'userAgent', { value: ua, configurable: true });
  Object.defineProperty(nav, 'platform', { value: platform, configurable: true });
  Object.defineProperty(nav, 'maxTouchPoints', { value: touch, configurable: true });
  w.matchMedia = (q) => ({ matches: /coarse/.test(q) && touch > 0 });
  w.eval('var deferredPrompt=null,_invBarShowing=false,_DEMO_ON_ARRIVAL=false,_DEMO_RESUME=false,_PACKET_ON_ARRIVAL=false,ICON={check:""};function _authActionPending(){return false;}\n' + code);
  return w;
}

/* what the person can read: hidden rows do not count */
function read(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('[style*="display: none"]').forEach((n) => n.remove());
  return c.textContent.replace(/\s+/g, ' ').trim();
}
function screens(ua, platform, touch) {
  const w = load(ua, platform, touch);
  const d = w.document;
  w.openInstall();
  const sheet = read(d.getElementById('installBody'));
  const shown = w.maybeInstallGate();
  return { sheet, gate: shown ? read(d.getElementById('installGate')) : '' };
}

const phone = (os, ver) => 'Mozilla/5.0 (iPhone; CPU iPhone OS ' + os + ' like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/' + ver + ' Mobile/15E148 Safari/604.1';
const mac = (ver) => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/' + ver + ' Safari/605.1.15';
const has = (s, words) => words.every((x) => s.includes(x));

/* iOS 26 and later Safari freeze "OS 18_6" in the user agent, so Version is what tells them apart. */
let s = screens(phone('18_6', '27.0'), 'iPhone', 5);
for (const [where, x] of Object.entries(s)) {
  t('iOS 27 ' + where + ': page menu on the left, then Share', has(x, ['page menu', 'left of the address bar', 'Share']), x);
  t('iOS 27 ' + where + ': View More, Add to Home Screen, Open as Web App', has(x, ['View More', 'Add to Home Screen', 'Open as Web App']), x);
  t('iOS 27 ' + where + ': no ⋯ button', !/⋯|•••/.test(x), x);
  t('iOS 27 ' + where + ': Bottom or Top toolbar hint', has(x, ['Bottom or Top toolbar']), x);
}

s = screens(phone('18_6', '26.1'), 'iPhone', 5);
for (const [where, x] of Object.entries(s)) {
  t('iOS 26 ' + where + ': ⋯ by the address bar, then Share', /(⋯|•••)/.test(x) && has(x, ['address bar', 'Share']), x);
  t('iOS 26 ' + where + ': View More, then Add to Home Screen', has(x, ['View More', 'Add to Home Screen']) && !x.includes('page menu'), x);
  t('iOS 26 ' + where + ': Bottom or Top tab bar hint', has(x, ['Bottom or Top tab bar']), x);
}

for (const [name, ua] of [['iOS 18', phone('18_5', '18.5')], ['iOS 16', phone('16_7', '16.6')]]) {
  s = screens(ua, 'iPhone', 5);
  for (const [where, x] of Object.entries(s)) {
    t(name + ' ' + where + ': Share in the toolbar, then Add to Home Screen', has(x, ['Share', 'toolbar', 'Add to Home Screen']) && !/⋯|•••|page menu|View More/.test(x), x);
  }
}

/* iPadOS Safari says it is a Mac. Touch is what gives it away. */
for (const [name, ua, platform] of [['iPadOS 27', mac('27.0'), 'MacIntel'], ['iPadOS 26', mac('26.0'), 'MacIntel'], ['old iPad', 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 'iPad']]) {
  s = screens(ua, platform, 5);
  for (const [where, x] of Object.entries(s)) {
    t(name + ' ' + where + ': Share at the top, no phone menus, no Dock', has(x, ['Share', 'toolbar', 'Add to Home Screen']) && !/⋯|•••|page menu|Dock/.test(x), x);
    t(name + ' ' + where + ': View More only from iPadOS 26', x.includes('View More') === (name !== 'old iPad'), x);
  }
}

for (const ver of ['17.0', '18.5', '26.0', '27.0']) {
  const x = screens(mac(ver), 'MacIntel', 0).sheet;
  t('Mac Safari ' + ver + ': File or Share, then Add to Dock', has(x, ['File', 'Share', 'Add to Dock']) && !x.includes('Safari 16'), x);
}
const old = screens(mac('16.6'), 'MacIntel', 0).sheet;
t('Mac Safari 16: says Dock apps are not supported, and what to do', has(old, ['Safari 16 and earlier', 'Chrome', 'Edge']) && !old.includes('File'), old);

process.exit(fails ? 1 : 0);
