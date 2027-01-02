#!/usr/bin/env node
/* F6 (#562, Firestore offline audit 12/25): opening the app uses the page already saved on the phone at once.
 *
 * Why: the app page was network first. With bars but no data, every open sat on a blank screen for 3.5 seconds (measured 3,505 ms)
 * before the worker gave up and used the copy it already had, while the saved code and styles came back in 1 ms. A new release
 * never needed that wait: the app asks for a new worker (register and update()), the new worker saves its own page and code at
 * install, takes over, and the app reloads once nobody is typing or has a photo open (S6, #558). This fails when
 *   1. a network that never answers holds up the saved page (the old 3.5 second wait, or any wait at all), opened plainly or from a
 *      notice (an address with ?nk=...);
 *   2. with no saved page (the first open) the app does not come from the network, or no signal is anything but a plain failure;
 *   3. the network copy of this same release does not refresh the saved page behind it (a stale copy would then stay all release);
 *   4. a newer release on the network is kept as this release's page (it asks for code this release never saved, so the next open
 *      on a bad signal would wait or mix two releases), or does not have the worker look for the new release at once;
 *   5. install saves the page from the phone's ordinary web cache instead of asking past it (a page from the last release could
 *      then be the saved page for the whole new release);
 *   6. the reload after a new release stops waiting for words being typed, a photo picked (the S6 hold), an unsaved pick or the
 *      tour, does not save the place first (#698), or a new worker no longer takes over by itself. The sim (S6 repro 2, section 7
 *      of the sync block and the #698 block) runs that wait on the real page.
 *   7. any other page in the app folder (privacy, terms) is served the app page or loses its network first answer.
 * Pure Node, no network. Run: node scripts/harness-tests/appPage.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { plumbVersion } = require('../lib/release.js');
const { worker, page, offline } = require('../lib/fakeWorker.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const APP = path.join(__dirname, '..', '..', 'app');
const js = fs.readFileSync(path.join(APP, 'plumb.js'), 'utf8');
const sw = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
const version = plumbVersion(js);
const pageOf = (v, words) => '<html>' + words + '<script src="plumb.js?v=' + v + '"></script></html>';
const THIS = pageOf(version, 'saved page');
const silent = () => new Promise(() => {});   /* bars, no data: the request is sent and nothing ever comes back */
const timed = async (w, u, mode) => { const t0 = Date.now(); const r = await w.get(u, mode); return { r, ms: Date.now() - t0 }; };
const AT_ONCE = 300;   /* ms: the saved copy comes from the phone itself; the old wait was 3,500 */

(async () => {
  /* ---- 1. a network that never answers ---- */
  let w = worker({ './': THIS, 'index.html': THIS }, silent, { realTime: true });
  let { r, ms } = await timed(w, './', 'navigate');
  t('bars and no data: opening the app uses the saved page at once, not after 3.5 seconds', r.body === THIS && ms < AT_ONCE, ms + ' ms, ' + String(r.body).slice(0, 40));
  ({ r, ms } = await timed(w, './?nk=inv%3Ainv_1&ns=p2', 'navigate'));
  t('the same from a tapped notice (an address with ?nk=...): the saved page at once', r.body === THIS && ms < AT_ONCE, ms + ' ms, ' + String(r.body).slice(0, 40));
  ({ r, ms } = await timed(w, 'index.html', 'navigate'));
  t('the same for index.html', r.body === THIS && ms < AT_ONCE, ms + ' ms');
  w = worker({ 'index.html': THIS }, silent, { realTime: true });
  ({ r, ms } = await timed(w, './', 'navigate'));
  t('only index.html saved: that is the page, at once', r.body === THIS && ms < AT_ONCE, ms + ' ms');

  /* ---- 2. no saved page, or no signal ---- */
  w = worker({}, (u, res) => res(THIS));
  r = await w.get('./', 'navigate'); await w.behind();
  t('the first open (nothing saved): the page from the network, and it is kept for the next open', r.body === THIS && w.store.get(page('./')) === THIS, String(r.body).slice(0, 40));
  w = worker({ './': THIS }, offline);
  t('no signal at all: the saved page', (await w.get('./', 'navigate')).body === THIS);
  w = worker({}, offline);
  r = await w.get('./', 'navigate');   /* no answer at all is the browser's own network failure too */
  t('nothing saved and no signal: a plain failure, never a made-up page', !r || r.status === 599, r && String(r.body).slice(0, 40));

  /* ---- 3. the same release on the network refreshes the saved copy behind it ---- */
  const STALE = pageOf(version, 'stale copy'); const FRESH = pageOf(version, 'fresh copy');
  w = worker({ './': STALE }, (u, res, init) => (init && init.cache === 'no-cache' ? res(FRESH) : res(STALE)));
  r = await w.get('./', 'navigate'); await w.behind();
  t('this release on the network: the person gets the saved page now and the saved copy is refreshed for the next open', r.body === STALE && w.store.get(page('./')) === FRESH, w.store.get(page('./')));
  t('a refresh asked with ?nk=... is kept under the plain address, not one copy per address', ![...w.store.keys()].some((k) => k.includes('?')));
  w = worker({ './': THIS }, (u, res) => res('Not found', 404));
  await w.get('./', 'navigate'); await w.behind();
  t('a failed answer (a 404 while a release goes out) never replaces the saved page', w.store.get(page('./')) === THIS);

  /* ---- 4. a newer release on the network ---- */
  const NEWER = pageOf('9.9.9', 'next release');
  w = worker({ './': THIS, 'index.html': THIS }, (u, res) => res(NEWER));
  r = await w.get('./', 'navigate'); await w.behind();
  t('a newer release on the network: this open uses the saved page', r.body === THIS);
  t('and the newer page is never kept as this release (its code is not saved here)', w.store.get(page('./')) === THIS && w.store.get(page('index.html')) === THIS, w.store.get(page('./')));
  t('and the worker looks for the new release right away, so it reaches the phone', w.updates() === 1, 'asked ' + w.updates() + ' times');
  w = worker({ './': THIS }, (u, res) => res(FRESH));
  await w.get('./', 'navigate'); await w.behind();
  t('the same release on the network does not ask for a new release', w.updates() === 0, 'asked ' + w.updates() + ' times');

  /* ---- 5. install saves this release's page, not a copy from the ordinary web cache ---- */
  w = worker({}, (u, res) => res('a file'));
  const list = await w.install();
  t('install saves the page under both addresses the app opens with', list.includes('./') && list.includes('index.html'), list.join(' '));
  t('install asks past the ordinary web cache for every app file it saves, so the saved page is this release', list.length > 0 && list.every((u) => w.installedFresh.includes(u)), 'not fresh: ' + list.filter((u) => !w.installedFresh.includes(u)).join(' '));

  /* ---- 6. a new release still arrives, and the reload still waits ---- */
  t('a new worker takes over as soon as it is saved (install ends in skipWaiting, and the app sends SKIP_WAITING)',
    /\.then\(\(\) => self\.skipWaiting\(\)\)/.test(sw) && /e\.data === 'SKIP_WAITING'\) self\.skipWaiting\(\)/.test(sw) && /reg\.waiting\.postMessage\('SKIP_WAITING'\)/.test(js));
  t('the app looks for a new worker at start, when it comes back on screen, and every hour',
    /navigator\.serviceWorker\.register\('sw\.js'\)/.test(js) && /visibilitychange', function\(\)\{ if\(!document\.hidden\) swUpdate\(\); \}\);\s*swUpdate\(\);\s*setInterval\(swUpdate, 60\*60\*1000\)/.test(js));
  /* the wait itself, run as written in the app: the one check (appBusy), the wait (whenFree) and the reload (placeReload), with
     only what they ask swapped for this test */
  const wait = (/function appBusy\(\)\{[\s\S]*?\nfunction placeReload\(\)\{[^\n]*\n/.exec(js) || [''])[0];
  const life = (busy) => {   /* what the app does from the new release on, two seconds at a time, until it reloads */
    const did = []; const later = []; const now = Object.assign({ tour: false, words: false, photo: false, pick: false }, busy);
    const start = new Function('document', 'swTypingOpen', 'swPhotoOpen', 'formDirty', 'trapError', 'placeSave', 'pageReload', 'setTimeout', wait + '\nwhenFree(placeReload);');
    if (wait) start({ getElementById: (id) => (id === 'tourCatch' && now.tour ? {} : null) }, () => now.words, () => now.photo, () => now.pick, () => did.push('error'),
      () => did.push('place'), () => did.push('reload'), (fn, ms) => later.push([fn, ms]));
    return { now, did, tick: () => { const [fn, ms] = later.shift() || [() => {}, 0]; fn(); return ms; } };
  };
  t('the reload after a new release goes through the wait, and nothing else in the handler reloads the page',
    /if\(!hadController\)\{ hadController = true; return; \}[^\n]*\n\s*if\(reloading\) return;[\s\S]*?reloading = true;\s*whenFree\(placeReload\);\s*\}\);/.test(js) && !/reloading = true;[\s\S]{0,200}location\.reload/.test(js));
  t('nobody in the middle of something: the place is saved, then one reload, at once', life({}).did.join() === 'place,reload', life({}).did.join());
  for (const [what, busy] of [['words are typed', { words: true }], ['a photo is picked (S6)', { photo: true }], ['a form has an unsaved pick (#698)', { pick: true }], ['the tour is on', { tour: true }]]) {
    const l = life(busy); const ms = l.tick(); l.tick(); const held = l.did.length === 0;
    Object.keys(busy).forEach((k) => { l.now[k] = false; }); l.tick(); l.tick();
    t('the reload after a new release still waits while ' + what + ', then the place is saved and it reloads once', held && ms > 0 && ms <= 2000 && l.did.join() === 'place,reload', JSON.stringify({ held, ms, did: l.did }));
  }
  t('the reload when the signal comes back asks the same check and keeps the place too (#698)',
    /function sdkReloadOnSignal\(\)\{[\s\S]*?if\(appBusy\(\)\)\{setTimeout\(go,2000\);return;\}[\s\S]*?placeReload\(\);\s*\}\)\(\);/.test(js));

  /* ---- 7. other pages in the app folder ---- */
  w = worker({ './': THIS, 'index.html': THIS }, (u, res) => res('the privacy page'));
  t('the privacy page still comes from the network, never as the app page', (await w.get('privacy.html', 'navigate')).body === 'the privacy page');

  console.log(fails ? '\n' + fails + ' app page check(s) failed' : '\nall app page checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL the app page checks threw: ' + (e && e.stack)); process.exit(1); });
