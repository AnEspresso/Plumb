#!/usr/bin/env node
/* #481 (phase 2 of the plumb.html split, after appCss.test.js): the app's code lives in app/plumb.js.
 *
 * Why: 21,000 lines of code sat inside app/plumb.html. Now the page asks for them by address, so the page and its code can miss each
 * other: an old copy of the code in a new page, or no code at all on a bad signal, which is an app that opens and does nothing. This
 * fails when
 *   1. the page grows code of its own again (two tiny pieces in the head stay), stops asking for plumb.js with its own release number,
 *      or asks for it in a way that changes when it runs (defer, async, a module, another place in the page);
 *   2. plumb.js does not run as one script, loses a block, or holds a closing script tag as plain text;
 *   3. the worker does not save the exact address the page asks for, or serves the wrong thing for it: the saved code first, the last
 *      saved code when there is no signal or the signal is stuck, never index.html or the styles, and never a failed answer kept;
 *   4. the test page (app/appfile.js, pageSource) loses a line of code, or takes a page that is not whole.
 * Pure Node, no network. Run: node scripts/harness-tests/appJs.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { pageSource, codeFile, contentType, SCRIPT, SCRIPT_TAG, STYLES_LINK } = require('../../app/appfile.js');
const { plumbVersion, swExpected, swCache, stylesVersion, scriptVersion } = require('../lib/release.js');
const { worker, page, offline } = require('../lib/fakeWorker.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const APP = path.join(__dirname, '..', '..', 'app');
const html = fs.readFileSync(path.join(APP, 'plumb.html'), 'utf8');
const js = fs.readFileSync(SCRIPT, 'utf8');

/* ---- 1. the page ---- */
const version = plumbVersion(js);
/* what is wrong with how a page carries its code, in words; empty when nothing is */
function pageProblems(src) {
  const bad = [];
  const scripts = [...src.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => ({ attrs: m[1], text: m[2], at: m.index }));
  const inline = scripts.filter((s) => !/\bsrc=/.test(s.attrs));
  const loaded = scripts.filter((s) => /\bsrc=/.test(s.attrs));
  const headEnd = src.indexOf('</head>');
  if (inline.length !== 2 || inline.some((s) => s.at > headEnd)) bad.push(inline.length + ' pieces of code in the page, there must be two, both in the head (put app code in plumb.js)');
  if (inline.some((s) => s.text.length > 800)) bad.push('a piece of code in the head has grown past 800 characters (put app code in plumb.js)');
  if (loaded.length !== 1 || !/^ src="plumb\.js\?v=[\d.]+"$/.test(loaded[0].attrs)) bad.push('the page must load one file, as a plain <script src="plumb.js?v=<version>"></script>');
  else {
    const at = loaded[0].at;
    if (src.indexOf('id="devpanel"') > at || src.indexOf('id="login"') > at || at < headEnd) bad.push('plumb.js must come after the screens it draws on');
    if (src.indexOf('id="deskBar"') < at) bad.push('plumb.js must come right before the deskBar, where the code always ran');
  }
  return bad;
}
const problems = pageProblems(html);
t('plumb.html has no app code of its own and loads plumb.js once, where the code always ran', problems.length === 0, problems.join(' | '));
t('the page asks for the code with its own release number, the same as the styles', !!version && scriptVersion(html) === version && stylesVersion(html) === version, scriptVersion(html) + ' and ' + stylesVersion(html) + ' in an app at ' + version);
t('sw.js and SW_CACHE_EXPECTED are that release too', swCache(fs.readFileSync(path.join(APP, 'sw.js'), 'utf8')) === 'plumb-v' + version && swExpected(js) === 'plumb-v' + version);
t('the text size and the sign-in scripts still load from the head, before the code', /plumb\.textSize/.test(html.slice(0, html.indexOf('</head>'))) && /firebase-app-compat\.js/.test(html.slice(0, html.indexOf('</head>'))));
const tag = SCRIPT_TAG.exec(html)[0];
t('bites: code written in the page again', pageProblems(html.replace('</body>', '<script>function x(){}</script></body>')).length === 1);
t('bites: plumb.js with defer', pageProblems(html.replace(tag, tag.replace('<script ', '<script defer '))).length === 1);
t('bites: plumb.js without its release number', pageProblems(html.replace(tag, '<script src="plumb.js"></script>')).length === 1);
t('bites: plumb.js moved into the head', pageProblems(html.replace(tag, '').replace('</head>', tag + '</head>')).length >= 1);

/* ---- 2. the code ---- */
const compiles = (src) => { try { new vm.Script(src, { filename: 'plumb.js' }); return ''; } catch (e) { return e.message; } };
t('plumb.js compiles as one script, the way the phone runs it', compiles(js) === '', compiles(js));
const names = [...js.matchAll(/^\/\* @block ([\w-]+) \*\/$/gm)].map((m) => m[1]);
t('the two blocks are named, in order', names.join() === 'app,worker', names.join());
t('plumb.js holds no closing script tag as plain text', !/<\/script/i.test(js));

/* ---- 3. the worker ---- */
const NOW = 'plumb.js?v=' + version;
const OLD = 'plumb.js?v=1.0.0';
(async () => {
  const list = await worker({}, (u, res) => res('a file')).install();
  t('the worker saves the exact address the page asks for', html.includes('src="' + NOW + '"') && list.includes(NOW) && list.includes('index.html'), NOW + ' in ' + list.join(' '));

  let w = worker({ [NOW]: 'new code', [OLD]: 'old code' }, offline);
  t('no signal: the page gets its own saved code', (await w.get(NOW)).body === 'new code');

  w = worker({ [OLD]: 'old code', 'index.html': 'the page' }, (u, res) => res('new code'));
  t('a new page never gets the last release code when there is signal', (await w.get(NOW)).body === 'new code');
  t('and the new code is kept for the next open with no signal', w.store.get(page(NOW)) === 'new code');

  w = worker({ [OLD]: 'old code', 'index.html': 'the page' }, offline);
  t('the signal drops between the page and its code: the last saved code, not an app that does nothing', (await w.get(NOW)).body === 'old code');

  w = worker({ [OLD]: 'old code' }, () => new Promise(() => {}));
  t('the signal is stuck: the last saved code', (await w.get(NOW)).body === 'old code');

  w = worker({ [OLD]: 'old code' }, (u, res) => res('not found', 404));
  t('a 404 while a release goes out: the last saved code', (await w.get(NOW)).body === 'old code');
  t('and the 404 is not kept', !w.store.has(page(NOW)));

  w = worker({ 'index.html': 'the page', 'plumb.css?v=1.0.0': 'old styles' }, offline);
  t('nothing saved and no signal: a plain failure, never index.html or the styles as code', (await w.get(NOW)).status === 599);

  /* ---- 4. the tests see the whole page ---- */
  const whole = pageSource();
  const back = [...whole.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map((m) => m[1]).slice(-2);
  t('pageSource puts every block back, and loses no line', back.map((x, i) => '/* @block ' + names[i] + ' */\n' + x).join('') === js.slice(js.indexOf('/* @block app */\n')));
  const [above, below] = html.split(SCRIPT_TAG);
  t('pageSource leaves the rest of the page alone', whole.endsWith('</script>' + below) && whole.startsWith(above.split(STYLES_LINK)[0]) && whole.includes(above.split(STYLES_LINK)[1] + '<script>\n'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appjs-'));
  const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), s); return path.join(tmp, f); };
  const reason = (f) => { try { pageSource(f); return ''; } catch (e) { return e.message; } };
  t('a planted copy of the page elsewhere still gets the app code', pageSource(put('x.html', html)) === whole && codeFile(path.join(tmp, 'x.html')) === SCRIPT);
  put('bug/plumb.js', js.replace('/* @block worker */', 'var planted=1;\n/* @block worker */'));
  t('a planted plumb.js next to the page is the one that runs', pageSource(put('bug/plumb.html', html)).includes('var planted=1;') && codeFile(path.join(tmp, 'bug/plumb.html')) === path.join(tmp, 'bug/plumb.js'));
  const old = put('old.html', '<style>a{}</style><script>var a=1;</script>');
  t('an old page with its own code is read as it is', pageSource(old) === fs.readFileSync(old, 'utf8') && codeFile(old) === old);
  t('a page that loads plumb.js without its release number stops the test', /without its release number/.test(reason(put('bare.html', html.replace(tag, '<script src="plumb.js"></script>')))));
  put('above/plumb.js', 'var early=1;\n' + js);
  t('code above the first block still runs in the tests, first, as it does on the phone', pageSource(put('above/plumb.html', html)).indexOf('<script>\nvar early=1;\n') > 0);
  put('close/plumb.js', js + 'var s="</script>";\n');
  t('a closing script tag in the code stops the test (it would cut the page short)', /closing script tag/.test(reason(put('close/plumb.html', html))));
  fs.rmSync(tmp, { recursive: true, force: true });
  t('the test servers send the code as code', contentType('plumb.js') === 'text/javascript');

  if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
  console.log('\nall app code checks passed');
})().catch((e) => { console.log('FAIL the checks did not finish: ' + (e && e.stack)); process.exit(1); });
