#!/usr/bin/env node
/* #534: the Add to Home Screen steps must match the Safari the person is holding. On iOS 27 Compact the install
 * screen told Peter to tap a ⋯ button that is not there. This runs the real #installGate markup and the real
 * detection, gate and sheet functions from app/plumb.js under each phone's user agent.
 *
 * No jsdom: the guard job runs every harness test with plain node and no npm ci, so a devDependency is not there
 * (#535 failed the guard with "Cannot find module 'jsdom'", like #498 before it). The markup is read by the small
 * DOM below, built from node built-ins, which knows only what the install code uses: getElementById, innerHTML,
 * textContent, style.display and classList. harnessBuiltinsOnly.test.js now fails any harness test that needs a package.
 * Run: node scripts/harness-tests/installSteps.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ── a small DOM: just what maybeInstallGate and openInstall touch, with node built-ins only ── */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const decode = (x) => x.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === '#') return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }[k];
});
class El {
  constructor(tag, attrs) {
    this.tag = tag;
    this.attrs = attrs;
    this.children = [];
    this.id = attrs.id || '';
    const d = /(?:^|;)\s*display\s*:\s*([^;]+)/i.exec(attrs.style || '');
    this.style = { display: d ? d[1].trim() : '' };
    const cls = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
    this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) };
  }
  get textContent() { return this.children.map((c) => (c instanceof El ? c.textContent : c.text)).join(''); }
  set textContent(v) { this.children = [{ text: String(v) }]; }
  set innerHTML(v) { this.children = parseHtml(String(v)).children; }
}
function parseHtml(html) {
  const root = new El('#root', {});
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>|[^<]+|</g;
  let m;
  while ((m = TOKEN.exec(html))) {
    if (m[1]) { /* a closing tag closes up to its open element, and is ignored when none is open */
      const at = stack.map((n) => n.tag).lastIndexOf(m[1].toLowerCase());
      if (at > 0) stack.length = at;
    } else if (m[2]) {
      const attrs = {};
      for (const a of m[3].matchAll(/([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      const el = new El(m[2].toLowerCase(), attrs);
      top().children.push(el);
      if (/^(script|style)$/.test(el.tag)) throw new Error('this test reads no script or style markup: ' + el.tag);
      if (!VOID.has(el.tag) && !m[4]) stack.push(el);
    } else if (m[0][0] !== '<' || m[0] === '<') top().children.push({ text: decode(m[0]) });
  }
  return root;
}
function byId(n, id) {
  for (const c of n.children) {
    if (!(c instanceof El)) continue;
    if (c.id === id) return c;
    const hit = byId(c, id);
    if (hit) return hit;
  }
  return null;
}
const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

const APP = path.join(__dirname, '..', '..', 'app');
const html = fs.readFileSync(path.join(APP, 'plumb.html'), 'utf8');
const lines = fs.readFileSync(path.join(APP, 'plumb.js'), 'utf8').split('\n');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

/* every install helper, gate and sheet function, cut from the app as written */
const WANT = /^(async )?function (ios[A-Za-z0-9]*|isIOSdevice|isIPad|isSafariBrowser|isInAppBrowser|isMacSafari|isDesktopFirefox|isSamsungBrowser|isAndroid|isStandalone|isStandalonePWA|isCoarseMobile|hasFirstHouse|maybeInstallGate|openInstall)\(/;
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
  const root = parseHtml('<body>' + gate + '<div id="installScrim"><div id="installBody"></div></div></body>');
  const body = root.children.find((c) => c instanceof El && c.tag === 'body');
  const w = {
    navigator: { userAgent: ua, platform, maxTouchPoints: touch },
    matchMedia: (q) => ({ matches: /coarse/.test(q) && touch > 0 }),
    document: { body, getElementById: (id) => byId(root, id) },
    localStorage: store(),
    sessionStorage: store(),
    location: { search: '', href: 'https://siteplumb.com/app/' },
  };
  w.window = w;
  vm.createContext(w);
  /* #679: the full-page ask is for a phone that is signed in and has its first house, so this one is */
  vm.runInContext('var state={session:{role:"builder"}};function appMode(){return "real";}function visibleProjects(){return [{}];}var deferredPrompt=null,_invBarShowing=false,_DEMO_ON_ARRIVAL=false,_DEMO_RESUME=false,_PACKET_ON_ARRIVAL=false,ICON={check:""};function _authActionPending(){return false;}\n' + code, w);
  return w;
}

/* what the person can read: hidden rows do not count */
function read(el) {
  const vis = (n) => (n instanceof El ? (n.style.display === 'none' ? '' : n.children.map(vis).join('')) : n.text);
  return vis(el).replace(/\s+/g, ' ').trim();
}
function screens(ua, platform, touch) {
  const w = load(ua, platform, touch);
  const d = w.document;
  w.openInstall();
  const sheet = read(d.getElementById('installBody'));
  const shown = w.maybeInstallGate();
  /* maybeInstallGate swallows its own errors, so a DOM call this small DOM lacks would hide the gate, never fail it */
  if (touch > 0) t('the install gate opens on a touch screen (' + platform + ', ' + ua.slice(13, 60) + ')', shown === true);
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
