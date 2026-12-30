#!/usr/bin/env node
/* Pre-merge release check. If a pull request changes anything the phone downloads, the release edits must
 * have been made (npm run bump makes them all):
 *   1. the version in app/plumb.js is greater than the base's;
 *   2. app/sw.js CACHE is plumb-v<that version>;
 *   3. app/plumb.js SW_CACHE_EXPECTED is that same plumb-v<version> (2.602.0 shipped with it one version behind
 *      and only the full sim caught it);
 *   4. app/plumb.html links plumb.css?v=<that version> and loads plumb.js?v=<that version>, so a phone never opens the new page with
 *      the last release's styles or code.
 * A base from before the code moved out of the page (no app/plumb.js) has its version read from app/plumb.html.
 *
 * app/index.html is not committed. scripts/build-site.sh builds it from app/plumb.html and fails the build if the two differ
 * (tested by scripts/harness-tests/buildSite.test.js), so there is no copy here to compare.
 *
 * "Anything the phone downloads" is the same list scripts/build-site.sh copies into the site: the app pages, plumb.css, plumb.js, p.css (the styles of p.html) and p-es.js (its Spanish words), h.html (the homeowner's look-only page),
 * manifest.json, sw.js, p-sw.js (the packet page's own worker) and app/tour-audio/. Test and tooling files that live under app/ (sim.js, qa*.js,
 * breakit.js, moneyflows.js, dupdefs.js, subfilter.js, qa-baseline/, tour-kit/, restore-*, package.json)
 * never reach a phone, so a change to only those is skipped and passes.
 *
 *   node scripts/releaseCheck.js --base <git ref or sha>     compares the working tree (in CI, HEAD) to the base; exit 0 ok or skipped, 1 not ok, 2 cannot run
 */
'use strict';
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { cmpVersion, plumbVersion, swCache, swExpected, stylesVersion, scriptVersion, versionSource } = require('./lib/release.js');

const SHIPPED_FILES = new Set(['app/plumb.html', 'app/plumb.css', 'app/plumb.js', 'app/p.html', 'app/p.css', 'app/p-es.js', 'app/h.html', 'app/privacy.html', 'app/terms.html', 'app/manifest.json', 'app/sw.js', 'app/p-sw.js']);
const isShipped = (f) => SHIPPED_FILES.has(String(f || '')) || String(f || '').startsWith('app/tour-audio/');

const FIX = ' Run: npm run bump -- <new version> "<short subtitle>" and commit the files it changes.';

/* check({changed: [paths], base: {path: text}, head: {path: text}}) -> {ok, skipped, reasons} */
function check({ changed, base, head }) {
  const ship = (changed || []).filter(isShipped);
  if (!ship.length) return { ok: true, skipped: true, reasons: [], note: 'no app file that a phone downloads changed' };
  const reasons = [];
  const fail = (s) => reasons.push(s + FIX);
  const plumb = head['app/plumb.html'], code = head['app/plumb.js'], sw = head['app/sw.js'];

  const headV = plumbVersion(code);
  const baseV = plumbVersion(versionSource((p) => (base[p] == null ? null : base[p])));
  if (headV == null) fail('app/plumb.js has no PLUMB_VERSION line in the form const PLUMB_VERSION=\'x.y.z - subtitle\';');
  if (baseV == null) fail('the base has no readable PLUMB_VERSION, so the new version cannot be compared');
  if (headV != null && baseV != null && !(cmpVersion(headV, baseV) > 0)) {
    fail(`The app changed (${ship.join(', ')}) but the version is ${headV}, not greater than the base ${baseV}.`);
  }

  const cache = swCache(sw);
  if (cache == null) fail('app/sw.js has no CACHE line in the form const CACHE = \'plumb-v<version>\';');
  else if (headV != null && cache !== 'plumb-v' + headV) fail(`app/sw.js CACHE is ${cache} but it must be plumb-v${headV}.`);

  const expected = swExpected(code);
  if (expected == null) fail('app/plumb.js has no SW_CACHE_EXPECTED line in the form const SW_CACHE_EXPECTED=\'plumb-v<version>\';');
  else if (headV != null && expected !== 'plumb-v' + headV) fail(`app/plumb.js SW_CACHE_EXPECTED is ${expected} but it must be plumb-v${headV}, the same as sw.js CACHE.`);

  const styles = stylesVersion(plumb);
  if (styles == null) fail('app/plumb.html has no styles link in the form <link rel="stylesheet" href="plumb.css?v=<version>">');
  else if (headV != null && styles !== headV) fail(`app/plumb.html links plumb.css?v=${styles} but it must be ?v=${headV}, or a phone keeps the old styles.`);

  const script = scriptVersion(plumb);
  if (script == null) fail('app/plumb.html has no script tag in the form <script src="plumb.js?v=<version>"></script>');
  else if (headV != null && script !== headV) fail(`app/plumb.html loads plumb.js?v=${script} but it must be ?v=${headV}, or a phone keeps the old code.`);

  if (plumb == null) fail('app/plumb.html is missing.');
  if (code == null) fail('app/plumb.js is missing.');

  return { ok: reasons.length === 0, skipped: false, reasons };
}

const git = (args) => {
  const r = cp.spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
};
const readAt = (ref, p) => { const r = cp.spawnSync('git', ['show', `${ref}:${p}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 ? r.stdout : null; };

const readNow = (p) => { try { return fs.readFileSync(path.join(root(), p), 'utf8'); } catch (e) { return null; } };
const root = () => git(['rev-parse', '--show-toplevel']).trim();

function main(argv) {
  const i = argv.indexOf('--base');
  if (i < 0 || !argv[i + 1]) { console.error('usage: node scripts/releaseCheck.js --base <git ref or sha>'); return 2; }
  const baseRef = argv[i + 1];
  let changed;
  try {
    git(['rev-parse', '--verify', baseRef + '^{commit}']);
    /* base against the working tree: in CI that is HEAD, on a laptop it also sees edits not yet committed */
    changed = git(['diff', '--name-only', baseRef]).split('\n').concat(git(['ls-files', '--others', '--exclude-standard']).split('\n')).filter(Boolean);
  }
  catch (e) { console.error('release check could not run: ' + e.message); return 2; }
  const paths = ['app/plumb.html', 'app/plumb.js', 'app/sw.js'];
  const base = {}, head = {};
  for (const p of paths) { base[p] = readAt(baseRef, p); head[p] = readNow(p); }
  const r = check({ changed, base, head });
  if (r.skipped) { console.log('release check: skipped, ' + r.note); return 0; }
  if (r.ok) { console.log(`release check: ok, version ${plumbVersion(head['app/plumb.js'])} is greater than ${plumbVersion(versionSource((p) => base[p]))}, sw.js and SW_CACHE_EXPECTED are in step`); return 0; }
  console.log('release check: FAILED');
  for (const x of r.reasons) console.log(' - ' + x);
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { check, isShipped, cmpVersion };
