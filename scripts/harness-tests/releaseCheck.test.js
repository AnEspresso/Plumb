#!/usr/bin/env node
/* Tests for scripts/releaseCheck.js (the pre-merge version check) and scripts/bump.js (npm run bump).
 * Pure Node. Part of the end-to-end cases use a throwaway git repo under the OS temp folder.
 * Run: node scripts/harness-tests/releaseCheck.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');
const { check, isShipped, cmpVersion } = require('../releaseCheck.js');
const { bump, validateText } = require('../bump.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* ---- fixture: a tiny app with the same shapes as the real files ---- */
const page = (v) => `<!doctype html><link rel="stylesheet" href="plumb.css?v=${v}">\n<script src="plumb.js?v=${v}"></script>\n<p>the end</p>`;
const code = (v, sub, appv, swv) => `/* the app */\nconst PLUMB_VERSION='${v} - ${sub}';   /* 12/14: ${v}: ${sub}. 12/13: 2.0.0: older note. */\nconst APP_VERSION=${appv};          /* build number (epoch ms), AnEspresso-style */\nconst SW_CACHE_EXPECTED='plumb-v${swv || v}';     /* keep in sync with sw.js CACHE on each deploy */\nfoo();\n`;
const sw = (v) => `/* Plumb service worker\n   Bump CACHE when you ship a new build so clients update. */\nconst CACHE = 'plumb-v${v}';\nconst SHELL = ['./'];\n`;
const files = (v, sub, appv, extra) => Object.assign({ 'app/plumb.html': page(v), 'app/plumb.js': code(v, sub, appv), 'app/sw.js': sw(v) }, extra || {});
const run = (base, head, changed) => check({ changed, base, head });

const BASE = files('2.590.0', 'Base text', 1800165600000);
const GOOD = files('2.591.0', 'New text', 1800169200000);
const edited = (f) => Object.assign({}, f, { 'app/plumb.js': f['app/plumb.js'].replace('foo();', 'foo();bar();') });
const APP_CHANGED = ['app/plumb.html', 'app/plumb.js', 'app/sw.js'];

/* ---- which files count ---- */
t('shipped app files are recognised', ['app/plumb.html', 'app/plumb.css', 'app/plumb.js', 'app/sw.js', 'app/p.html', 'app/p.css', 'app/p-es.js', 'app/privacy.html', 'app/terms.html', 'app/manifest.json', 'app/tour-audio/a.mp3'].every(isShipped));
t('test and tooling files under app/ are not shipped', !['app/sim.js', 'app/qa.js', 'app/qa-smoke.js', 'app/breakit.js', 'app/moneyflows.js', 'app/dupdefs.js', 'app/subfilter.js', 'app/package.json', 'app/node_modules', 'app/qa-baseline/x.png', 'app/tour-kit/x.md', 'app/restore-2.319.0-full-site/plumb.html', 'scripts/a.js', 'README.md'].some(isShipped));

/* F3 (#563): every app file the site serves needs a new release when it changes, so the two lists cannot drift (p-sw.js was new) */
const served = ((/APP_FILES=\(([^)]*)\)/.exec(fs.readFileSync(path.join(__dirname, '..', 'build-site.sh'), 'utf8')) || [])[1] || '').trim().split(/\s+/).filter(Boolean);
t('every app file scripts/build-site.sh serves is a shipped file here', served.length > 5 && served.includes('p-sw.js') && served.every((f) => isShipped('app/' + f)), served.filter((f) => !isShipped('app/' + f)).join(' '));
t('app/index.html is not a shipped source file (the build makes it from plumb.html)', !isShipped('app/index.html'));

/* ---- version compare ---- */
t('2.591.0 is greater than 2.590.0', cmpVersion('2.591.0', '2.590.0') > 0);
t('2.1000.0 is greater than 2.999.0 (numbers, not text)', cmpVersion('2.1000.0', '2.999.0') > 0);
t('3.0.0 is greater than 2.999.9', cmpVersion('3.0.0', '2.999.9') > 0);
t('equal versions compare equal', cmpVersion('2.590.0', '2.590.0') === 0);
t('a bad version string gives NaN, never a pass', Number.isNaN(cmpVersion('x', '2.590.0')));

/* ---- the check ---- */
let r = run(BASE, GOOD, APP_CHANGED);
t('correct bump passes', r.ok === true && r.skipped === false && r.reasons.length === 0, JSON.stringify(r));

r = run(BASE, edited(BASE), APP_CHANGED);
t('app change with no bump fails', r.ok === false && r.reasons.some((x) => /version/i.test(x) && /2\.590\.0/.test(x)), JSON.stringify(r));

const lower = files('2.589.0', 'Older', 1800165600000);
r = run(BASE, lower, APP_CHANGED);
t('a version that went down fails', r.ok === false && r.reasons.some((x) => /greater|bump/i.test(x)), JSON.stringify(r));

const staleSw = Object.assign({}, GOOD, { 'app/sw.js': sw('2.590.0') });
r = run(BASE, staleSw, APP_CHANGED);
t('bumped but sw.js cache stale fails', r.ok === false && r.reasons.some((x) => /sw\.js/.test(x) && /plumb-v2\.591\.0/.test(x)), JSON.stringify(r));

/* 2.602.0 (PR #307): bump moved sw.js CACHE but not SW_CACHE_EXPECTED in the app, and only the full sim noticed */
const staleExpected = Object.assign({}, GOOD, { 'app/plumb.js': code('2.591.0', 'New text', 1800169200000, '2.590.0') });
r = run(BASE, staleExpected, APP_CHANGED);
t('bumped but plumb.js SW_CACHE_EXPECTED stale fails', r.ok === false && r.reasons.some((x) => /SW_CACHE_EXPECTED/.test(x) && /plumb-v2\.590\.0/.test(x) && /plumb-v2\.591\.0/.test(x)), JSON.stringify(r));

const noExpected = Object.assign({}, GOOD, { 'app/plumb.js': GOOD['app/plumb.js'].replace(/const SW_CACHE_EXPECTED=[^\n]*\n/, '') });
r = run(BASE, noExpected, APP_CHANGED);
t('a plumb.js with no SW_CACHE_EXPECTED line fails (never a quiet pass)', r.ok === false && r.reasons.some((x) => /SW_CACHE_EXPECTED/.test(x)), JSON.stringify(r));

const noSw = Object.assign({}, GOOD, { 'app/sw.js': 'const X = 1;\n' });
r = run(BASE, noSw, APP_CHANGED);
t('a sw.js with no CACHE line fails (never a quiet pass)', r.ok === false && r.reasons.some((x) => /CACHE/.test(x)), JSON.stringify(r));

const noVer = Object.assign({}, GOOD, { 'app/plumb.js': 'nothing here' });
r = run(BASE, noVer, APP_CHANGED);
t('a plumb.js with no PLUMB_VERSION fails', r.ok === false && r.reasons.some((x) => /PLUMB_VERSION/.test(x)), JSON.stringify(r));

r = run(BASE, BASE, ['scripts/a.js', 'README.md']);
t('no app change is skipped and passes', r.ok === true && r.skipped === true, JSON.stringify(r));

r = run(BASE, BASE, ['app/sim.js', 'app/qa.js', 'app/moneyflows.js']);
t('test-only changes under app/ are skipped and pass', r.ok === true && r.skipped === true, JSON.stringify(r));

r = run(BASE, BASE, []);
t('no files changed is skipped and passes', r.ok === true && r.skipped === true);

r = run(BASE, GOOD, ['app/sim.js', 'app/plumb.html']);
t('a mixed change (tooling plus shipped) is checked', r.skipped === false && r.ok === true, JSON.stringify(r));

r = run(BASE, BASE, ['app/manifest.json']);
t('a manifest-only change with no bump fails (it ships)', r.ok === false, JSON.stringify(r));

r = run(BASE, BASE, ['app/p.html']);
t('a p.html-only change with no bump fails (it ships)', r.ok === false, JSON.stringify(r));

r = run(BASE, edited(BASE), APP_CHANGED);
t('every reason names how to fix it (npm run bump)', r.reasons.every((x) => /npm run bump/.test(x)) && r.reasons.length > 0, JSON.stringify(r));

/* ---- bump: pure text rules ---- */
t('plain text is accepted', validateText('Your plan in Settings') === '');
t("an apostrophe is refused", /apostrophe/.test(validateText("Owner's plan")));
t('a semicolon is refused', /semicolon/.test(validateText('one; two')));
t('a backslash is refused', /backslash/.test(validateText('a\\b')));
t('a double quote is refused', /quote/.test(validateText('say "hi"')));
t('a comment close is refused', /\*\//.test(validateText('bad */ text')) || validateText('bad */ text') !== '');
t('empty text is refused', validateText('   ') !== '');
t('a newline is refused', validateText('a\nb') !== '');

/* ---- bump: writes all four files in a temp copy ---- */
const mk = (f) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bump-')); fs.mkdirSync(path.join(d, 'app')); for (const k of Object.keys(f)) fs.writeFileSync(path.join(d, k), f[k]); return d; };
const rd = (d, p) => fs.readFileSync(path.join(d, p), 'utf8');
const NOW = new Date(2026, 11, 15, 9, 0, 0);

let d = mk(BASE);
let res = bump({ root: d, version: '2.591.0', subtitle: 'New thing shows', note: 'The new thing now shows in Settings', now: NOW });
t('bump succeeds', res.ok === true, JSON.stringify(res));
t('bump writes PLUMB_VERSION with the new subtitle', /const PLUMB_VERSION='2\.591\.0 - New thing shows';/.test(rd(d, 'app/plumb.js')));
t('bump puts the dated note first in the changelog comment, older notes kept', /\/\* 12\/15: 2\.591\.0: The new thing now shows in Settings\. 12\/14: 2\.591\.0: Base|\/\* 12\/15: 2\.591\.0: The new thing now shows in Settings\. 12\/14:/.test(rd(d, 'app/plumb.js')) && rd(d, 'app/plumb.js').indexOf('12/13: 2.0.0: older note.') > 0);
t('bump raises APP_VERSION', /const APP_VERSION=1800169200000;/.test(rd(d, 'app/plumb.js')), rd(d, 'app/plumb.js').split('\n')[2]);
t('bump sets the sw.js cache tag', /const CACHE = 'plumb-v2\.591\.0';/.test(rd(d, 'app/sw.js')));
t('bump sets SW_CACHE_EXPECTED in plumb.js to the same cache tag', /const SW_CACHE_EXPECTED='plumb-v2\.591\.0';/.test(rd(d, 'app/plumb.js')), rd(d, 'app/plumb.js').split('\n')[3]);
t('bump writes no app/index.html (the site build makes it from plumb.html)', !fs.existsSync(path.join(d, 'app/index.html')) && res.files.join() === 'app/plumb.html,app/plumb.js,app/sw.js', JSON.stringify(res.files));
t('bump points the styles link at the new release', /<link rel="stylesheet" href="plumb\.css\?v=2\.591\.0">/.test(rd(d, 'app/plumb.html')), rd(d, 'app/plumb.html').split('\n')[0]);
t('what bump wrote passes the check against the old files', run(BASE, { 'app/plumb.html': rd(d, 'app/plumb.html'), 'app/plumb.js': rd(d, 'app/plumb.js'), 'app/sw.js': rd(d, 'app/sw.js') }, APP_CHANGED).ok === true);
t('bump points the script tag at the new release', /<script src="plumb\.js\?v=2\.591\.0"><\/script>/.test(rd(d, 'app/plumb.html')), rd(d, 'app/plumb.html'));
t('the rest of plumb.html and plumb.js is untouched', rd(d, 'app/plumb.html').endsWith('\n<p>the end</p>') && rd(d, 'app/plumb.js').startsWith('/* the app */\n') && rd(d, 'app/plumb.js').endsWith('foo();\n'));

/* note defaults to the subtitle */
d = mk(BASE);
res = bump({ root: d, version: '2.591.0', subtitle: 'Just a subtitle', now: NOW });
t('with no note, the subtitle is the changelog note', res.ok === true && /\/\* 12\/15: 2\.591\.0: Just a subtitle\. /.test(rd(d, 'app/plumb.js')), JSON.stringify(res));

/* bad text writes nothing */
for (const [label, sub, note] of [['apostrophe', "Owner's", undefined], ['semicolon', 'a; b', undefined], ['backslash', 'a\\b', undefined], ['bad note', 'fine', "it's bad"]]) {
  d = mk(BASE);
  res = bump({ root: d, version: '2.591.0', subtitle: sub, note, now: NOW });
  t(`bump refuses ${label} and writes nothing`, res.ok === false && rd(d, 'app/plumb.html') === BASE['app/plumb.html'] && rd(d, 'app/plumb.js') === BASE['app/plumb.js'] && rd(d, 'app/sw.js') === BASE['app/sw.js'] && !fs.existsSync(path.join(d, 'app/index.html')), JSON.stringify(res));
}

/* versions that are not greater write nothing */
for (const v of ['2.590.0', '2.589.0', '2.5.0', 'banana', '2.591', '2.591.0.1', 'v2.591.0']) {
  d = mk(BASE);
  res = bump({ root: d, version: v, subtitle: 'Text', now: NOW });
  t(`bump refuses version ${v} and writes nothing`, res.ok === false && rd(d, 'app/plumb.html') === BASE['app/plumb.html'] && rd(d, 'app/plumb.js') === BASE['app/plumb.js'] && rd(d, 'app/sw.js') === BASE['app/sw.js'], JSON.stringify(res));
}

/* a sw.js it cannot read stops everything, nothing half-written */
/* #467: the styles are their own file, linked with the release number. A stale number shows the new page in the old styles. */
const staleStyles = Object.assign({}, GOOD, { 'app/plumb.html': GOOD['app/plumb.html'].replace('plumb.css?v=2.591.0', 'plumb.css?v=2.590.0') });
r = run(BASE, staleStyles, APP_CHANGED);
t('bumped but the styles link still names the last release fails', r.ok === false && r.reasons.some((x) => /plumb\.css\?v=2\.590\.0/.test(x) && /2\.591\.0/.test(x)), JSON.stringify(r));
r = run(BASE, Object.assign({}, GOOD, { 'app/plumb.html': GOOD['app/plumb.html'].replace(/<link[^>]*>/, '') }), APP_CHANGED);
t('a plumb.html that links no styles fails (never a quiet pass)', r.ok === false && r.reasons.some((x) => /styles link/.test(x)), JSON.stringify(r));
r = run(BASE, BASE, ['app/plumb.css']);
t('a change to the styles alone still needs a new version', r.ok === false && r.reasons.some((x) => /plumb\.css/.test(x) && /not greater/.test(x)), JSON.stringify(r));
d = mk(Object.assign({}, BASE, { 'app/plumb.html': BASE['app/plumb.html'].replace(/<link[^>]*>/, '') }));
res = bump({ root: d, version: '2.591.0', subtitle: 'x', now: NOW });
t('bump refuses a plumb.html with no styles link and writes nothing', res.ok === false && /styles link/.test(res.error) && rd(d, 'app/sw.js') === BASE['app/sw.js'], JSON.stringify(res));

/* #481: the code is its own file too, loaded with the release number. A stale number runs the last release's code in the new page. */
const staleCode = Object.assign({}, GOOD, { 'app/plumb.html': GOOD['app/plumb.html'].replace('plumb.js?v=2.591.0', 'plumb.js?v=2.590.0') });
r = run(BASE, staleCode, APP_CHANGED);
t('bumped but the script tag still names the last release fails', r.ok === false && r.reasons.some((x) => /plumb\.js\?v=2\.590\.0/.test(x) && /2\.591\.0/.test(x)), JSON.stringify(r));
r = run(BASE, Object.assign({}, GOOD, { 'app/plumb.html': GOOD['app/plumb.html'].replace(/<script[^>]*><\/script>/, '') }), APP_CHANGED);
t('a plumb.html that loads no code fails (never a quiet pass)', r.ok === false && r.reasons.some((x) => /script tag/.test(x)), JSON.stringify(r));
r = run(BASE, Object.assign({}, GOOD, { 'app/plumb.js': null }), APP_CHANGED);
t('a missing plumb.js fails', r.ok === false && r.reasons.some((x) => /plumb\.js is missing/.test(x)), JSON.stringify(r));
r = run(BASE, BASE, ['app/plumb.js']);
t('a change to the code alone still needs a new version', r.ok === false && r.reasons.some((x) => /plumb\.js/.test(x) && /not greater/.test(x)), JSON.stringify(r));
d = mk(Object.assign({}, BASE, { 'app/plumb.html': BASE['app/plumb.html'].replace(/<script[^>]*><\/script>/, '') }));
res = bump({ root: d, version: '2.591.0', subtitle: 'x', now: NOW });
t('bump refuses a plumb.html with no script tag and writes nothing', res.ok === false && /script tag/.test(res.error) && rd(d, 'app/sw.js') === BASE['app/sw.js'] && rd(d, 'app/plumb.js') === BASE['app/plumb.js'], JSON.stringify(res));
/* the pull request that moved the code out: its base has the version lines in the page and no plumb.js */
const INLINE = { 'app/plumb.html': '<!doctype html><script>\n' + code('2.590.0', 'Base text', 1800165600000) + '</script>', 'app/plumb.js': null, 'app/sw.js': sw('2.590.0') };
r = run(INLINE, GOOD, APP_CHANGED);
t('a base from before the code moved out is read from its page', r.ok === true, JSON.stringify(r));
r = run(INLINE, BASE, APP_CHANGED);
t('and a missing bump against that base still fails', r.ok === false && r.reasons.some((x) => /not greater than the base 2\.590\.0/.test(x)), JSON.stringify(r));

/* a plumb.js with no SW_CACHE_EXPECTED line stops everything too */
d = mk(Object.assign({}, BASE, { 'app/plumb.js': BASE['app/plumb.js'].replace(/const SW_CACHE_EXPECTED=[^\n]*\n/, '') }));
res = bump({ root: d, version: '2.591.0', subtitle: 'Text', now: NOW });
t('bump with no SW_CACHE_EXPECTED line writes nothing at all', res.ok === false && /SW_CACHE_EXPECTED/.test(res.error || '') && rd(d, 'app/sw.js') === BASE['app/sw.js'], JSON.stringify(res));

d = mk(Object.assign({}, BASE, { 'app/sw.js': 'const X=1;\n' }));
res = bump({ root: d, version: '2.591.0', subtitle: 'Text', now: NOW });
t('bump with an unreadable sw.js writes nothing at all', res.ok === false && rd(d, 'app/plumb.html') === BASE['app/plumb.html'] && rd(d, 'app/plumb.js') === BASE['app/plumb.js'] && !fs.existsSync(path.join(d, 'app/index.html')), JSON.stringify(res));

/* APP_VERSION never goes down, even when the clock is behind it */
d = mk(BASE);
res = bump({ root: d, version: '2.591.0', subtitle: 'Text', now: new Date(2020, 0, 1) });
t('APP_VERSION still goes up when the clock is old', res.ok === true && /const APP_VERSION=1800169200000;/.test(rd(d, 'app/plumb.js')));
d = mk(BASE);
res = bump({ root: d, version: '2.591.0', subtitle: 'Text', now: new Date(2030, 0, 1) });
t('APP_VERSION follows a clock that is ahead', res.ok === true && +/const APP_VERSION=(\d+);/.exec(rd(d, 'app/plumb.js'))[1] === new Date(2030, 0, 1).getTime());

/* ---- end to end: a throwaway git repo and the real command line ---- */
const sh = (cwd, cmd, args) => cp.spawnSync(cmd, args, { cwd, encoding: 'utf8', env: cleanGitEnv({ BUMP_ROOT: cwd }) });
const repo = mk(BASE);
const git = (...a) => sh(repo, 'git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a]);
git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
const baseSha = git('rev-parse', 'HEAD').stdout.trim();
const cli = (...a) => sh(repo, process.execPath, [path.join(__dirname, '..', 'releaseCheck.js'), ...a]);

fs.writeFileSync(path.join(repo, 'app/plumb.js'), rd(repo, 'app/plumb.js').replace('foo();', 'foo();bar();'));
git('commit', '-qam', 'change the app, forget the bump');
let o = cli('--base', baseSha);
t('CLI: planted un-bumped app change exits 1 and says why', o.status === 1 && /version/i.test(o.stdout + o.stderr), o.stdout + o.stderr);

const b = sh(repo, process.execPath, [path.join(__dirname, '..', 'bump.js'), '2.591.0', 'Fixed it', 'It is fixed']);
t('CLI: bump exits 0', b.status === 0, b.stdout + b.stderr);
git('commit', '-qam', 'bump');
o = cli('--base', baseSha);
t('CLI: after bump the check exits 0', o.status === 0, o.stdout + o.stderr);

const b2 = sh(repo, process.execPath, [path.join(__dirname, '..', 'bump.js'), '2.591.0', 'Again']);
t('CLI: bump to the same version exits 1', b2.status === 1 && /greater/i.test(b2.stdout + b2.stderr), b2.stdout + b2.stderr);
const b3 = sh(repo, process.execPath, [path.join(__dirname, '..', 'bump.js'), '2.592.0', "it's"]);
t('CLI: bump with an apostrophe exits 1', b3.status === 1 && /apostrophe/i.test(b3.stdout + b3.stderr), b3.stdout + b3.stderr);
const b4 = sh(repo, process.execPath, [path.join(__dirname, '..', 'bump.js')]);
t('CLI: bump with no arguments prints usage and exits 1', b4.status === 1 && /usage/i.test(b4.stdout + b4.stderr));

fs.mkdirSync(path.join(repo, 'scripts'));
fs.writeFileSync(path.join(repo, 'scripts/x.js'), '1');
git('add', '-A'); git('commit', '-qm', 'tooling only');
const base2 = git('rev-parse', 'HEAD~1').stdout.trim();
o = cli('--base', base2);
t('CLI: a tooling-only change exits 0 as skipped', o.status === 0 && /skip/i.test(o.stdout), o.stdout + o.stderr);
o = cli('--base', 'doesnotexist');
t('CLI: an unknown base is an error, not a pass', o.status !== 0, o.stdout + o.stderr);

console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
