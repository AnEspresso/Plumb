#!/usr/bin/env node
/* npm run bump -- <new version> "<short subtitle>" ["<changelog note>"]
 *
 * Makes the release edits that used to be done by hand:
 *   app/plumb.js    PLUMB_VERSION becomes '<version> - <subtitle>', a dated note is put first in the changelog
 *                   comment after it (the note defaults to the subtitle), and APP_VERSION (the build number)
 *                   goes up (never down: the later of the clock and the old number plus one hour), and
 *                   SW_CACHE_EXPECTED becomes plumb-v<version> (the sim and releaseCheck need it equal to the sw.js CACHE);
 *   app/plumb.html  the styles link becomes plumb.css?v=<version> and the script tag plumb.js?v=<version> (so a new page never
 *                   opens with old styles or old code);
 *   app/sw.js       CACHE becomes plumb-v<version>;
 *   app/sim.js      SIM_VERSION becomes '<version> - <subtitle>' when the file has that line (12/20/2026: the pin used to be
 *                   moved by hand, and a stale pin cost a whole fix run, #337 to #338). A copy without app/sim.js is fine.
 * app/index.html is not committed any more: scripts/build-site.sh makes it from app/plumb.html when the site is built.
 * It refuses, and writes nothing, if the version is not x.y.z or not greater than the current one, or if the
 * text has an apostrophe, semicolon, backslash or double quote (the sim refuses those in the version string)
 * or a line break or a comment close.
 * BUMP_ROOT=<folder> points it at another copy of the repo (the tests use this). scripts/releaseCheck.js is the CI check that fails a pull request when these edits were skipped.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { VERSION_RE, PLUMB_VERSION_RE, APP_VERSION_RE, CACHE_RE, SW_EXPECTED_RE, STYLES_LINK_RE, SCRIPT_TAG_RE, SIM_VERSION_RE, cmpVersion } = require('./lib/release.js');

const HOUR = 3600000;

/* '' if the text is fine, else the reason it is refused */
function validateText(s) {
  s = String(s == null ? '' : s);
  if (!s.trim()) return 'the text is empty';
  if (s.indexOf("'") >= 0) return 'the text has an apostrophe (use the curly one if you need one)';
  if (s.indexOf(';') >= 0) return 'the text has a semicolon';
  if (s.indexOf('\\') >= 0) return 'the text has a backslash';
  if (s.indexOf('"') >= 0) return 'the text has a double quote';
  if (/[\r\n]/.test(s)) return 'the text has a line break';
  if (s.indexOf('*/') >= 0) return 'the text has */ which would end the changelog comment';
  return '';
}

function writeAtomic(file, text) {
  const tmp = file + '.bump-tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/* bump({root, version, subtitle, note, now}) -> {ok, error?, files?}. Validates everything before writing anything. */
function bump({ root, version, subtitle, note, now }) {
  const fail = (error) => ({ ok: false, error });
  version = String(version == null ? '' : version);
  if (!VERSION_RE.test(version)) return fail(`the version "${version}" must look like 2.591.0`);
  let bad = validateText(subtitle);
  if (bad) return fail('subtitle: ' + bad);
  const noteText = note == null || note === '' ? subtitle : note;
  bad = validateText(noteText);
  if (bad) return fail('note: ' + bad);

  const plumbPath = path.join(root, 'app', 'plumb.html');
  const codePath = path.join(root, 'app', 'plumb.js');
  const swPath = path.join(root, 'app', 'sw.js');
  const simPath = path.join(root, 'app', 'sim.js');
  let plumb, code, sw, sim = null;
  try { plumb = fs.readFileSync(plumbPath, 'utf8'); code = fs.readFileSync(codePath, 'utf8'); sw = fs.readFileSync(swPath, 'utf8'); } catch (e) { return fail('could not read the app files: ' + e.message); }
  try { sim = fs.readFileSync(simPath, 'utf8'); } catch (e) { sim = null; }
  const simPinned = sim != null && SIM_VERSION_RE.test(sim);

  const pm = PLUMB_VERSION_RE.exec(code);
  if (!pm) return fail('app/plumb.js has no PLUMB_VERSION line in the form const PLUMB_VERSION=\'x.y.z - subtitle\';');
  if (!(cmpVersion(version, pm[1]) > 0)) return fail(`the new version ${version} must be greater than the current ${pm[1]}`);
  const am = APP_VERSION_RE.exec(code);
  if (!am) return fail('app/plumb.js has no APP_VERSION line');
  if (!SW_EXPECTED_RE.test(code)) return fail('app/plumb.js has no SW_CACHE_EXPECTED line in the form const SW_CACHE_EXPECTED=\'plumb-v<version>\';');
  if (!STYLES_LINK_RE.test(plumb)) return fail('app/plumb.html has no styles link in the form <link rel="stylesheet" href="plumb.css?v=<version>">');
  if (!SCRIPT_TAG_RE.test(plumb)) return fail('app/plumb.html has no script tag in the form <script src="plumb.js?v=<version>"></script>');
  if (!CACHE_RE.test(sw)) return fail('app/sw.js has no CACHE line in the form const CACHE = \'plumb-v<version>\';');

  const d = now instanceof Date ? now : new Date();
  const stamp = `${d.getMonth() + 1}/${d.getDate()}`;
  const build = Math.max(d.getTime(), Number(am[1]) + HOUR);

  /* PLUMB_VERSION line: swap the value, then put the dated note first inside the comment that follows it. */
  let out = code.replace(PLUMB_VERSION_RE, () => `const PLUMB_VERSION='${version} - ${subtitle}';`);
  const at = out.indexOf(`const PLUMB_VERSION='${version} - ${subtitle}';`);
  const rest = out.slice(at);
  const lineEnd = rest.indexOf('\n') < 0 ? rest.length : rest.indexOf('\n');
  const line = rest.slice(0, lineEnd);
  const open = line.indexOf('/* ');
  const newLine = open >= 0
    ? line.slice(0, open + 3) + `${stamp}: ${version}: ${noteText}. ` + line.slice(open + 3)
    : line + `   /* ${stamp}: ${version}: ${noteText}. */`;
  out = out.slice(0, at) + newLine + rest.slice(lineEnd);
  out = out.replace(APP_VERSION_RE, () => `const APP_VERSION=${build};`);
  out = out.replace(SW_EXPECTED_RE, () => `const SW_CACHE_EXPECTED='plumb-v${version}';`);
  const newPage = plumb.replace(STYLES_LINK_RE, () => `<link rel="stylesheet" href="plumb.css?v=${version}">`)
    .replace(SCRIPT_TAG_RE, () => `<script src="plumb.js?v=${version}"></script>`);
  const newSw = sw.replace(CACHE_RE, () => `const CACHE = 'plumb-v${version}';`);

  writeAtomic(codePath, out);
  writeAtomic(plumbPath, newPage);
  writeAtomic(swPath, newSw);
  const files = ['app/plumb.html', 'app/plumb.js', 'app/sw.js'];
  if (simPinned) { writeAtomic(simPath, sim.replace(SIM_VERSION_RE, () => `const SIM_VERSION='${version} - ${subtitle}';`)); files.push('app/sim.js'); }
  return { ok: true, version, appVersion: build, files };
}

function main(argv) {
  const [version, subtitle, note] = argv;
  if (!version || subtitle == null) {
    console.error('usage: npm run bump -- <new version> "<short subtitle>" ["<changelog note>"]\n  example: npm run bump -- 2.591.0 "Your plan in Settings" "After paying, Settings shows Your plan"');
    return 1;
  }
  const r = bump({ root: process.env.BUMP_ROOT || path.join(__dirname, '..'), version, subtitle, note, now: new Date() });
  if (!r.ok) { console.error('bump refused: ' + r.error + '. Nothing was changed.'); return 1; }
  console.log(`bumped to ${r.version} (build ${r.appVersion}). Changed: ${r.files.join(', ')}`);
  if (!r.files.includes('app/sim.js')) console.log('Still by hand: the sim line that pins the version (no const SIM_VERSION line was found in app/sim.js).');
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { bump, validateText };
