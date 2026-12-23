#!/usr/bin/env node
/* Does this fix pull request add a check?  (audit 5: Peter's rule "a fix gets a check that fails before and
 * passes after" was prose; this makes it a gate.)
 *
 * A pull request is a FIX when its title starts with Fix (any case, an optional version first, as in
 * "2.562.0: Fix Free crews search") or it carries the label "fix". A fix that changes app/plumb.html,
 * app/plumb.css or app/plumb.js (the app source) must add a check:
 *   - at least one NET new t( call in app/sim.js (new t( lines minus removed t( lines, so a moved or merely
 *     reworded line is not new, and a check made always true, t('x', true), or a commented one does not count), or
 *   - at least one NET new line of code (not blank, not a comment) in another test file: app/breakit.js,
 *     app/moneyflows.js, app/*test*, functions/*.test.*, scripts/ (any *.test.* file);
 * and scripts/weakenedTests.js must not call the change weaker (fewer assertions or cases, a test switched
 * off, a looser number). Anything else is skipped and passes: a pull request that is not a fix, a fix that
 * does not change any of them (a tooling fix), and a push (a push has no title or label; the pull request
 * run is the gate, as with the release check).
 *
 * Known limit: it proves a check EXISTS, not that it fails on the old code. That part stays with the proof
 * the pull request body records against the main commit. It is also text only: it cannot tell a good check
 * from a poor one. Review is for that.
 *
 *   node scripts/strengtheningRequired.js --diff <file|-> --event <pull_request|push> [--title <text>] [--labels <a,b>]
 *     the diff is the pull request's unified diff against its base. Prints one line, then the reasons.
 *     Exit 0 ok or skipped, 1 fails, 2 bad usage. The title is only ever read as text.
 */
'use strict';
const fs = require('fs');
const { check: checkWeaker, parse, isComment, ALWAYS_TRUE } = require('./weakenedTests.js');

const PLUMB = ['app/plumb.html', 'app/plumb.css', 'app/plumb.js'];
const SIM = 'app/sim.js';
/* Other test files whose added lines count. weakenedTests.js looks at the same diff for the ones it knows. */
const OTHER_TEST = [
  /^app\/(breakit|moneyflows)\.js$/,
  /^app\/[^/]*test[^/]*$/i,
  /^functions\/(.*\/)?[^/]*\.test\.[a-z]+$/i,
  /^scripts\/(.*\/)?[^/]*\.test\.[a-z]+$/i,
];

const FIX_TITLE = /^\s*(?:\d+\.\d+\.\d+\s*[:\-]\s*)?fix(?:es|ed)?\b/i;
function isFixPull(title, labels) {
  if (FIX_TITLE.test(String(title == null ? '' : title))) return true;
  return (Array.isArray(labels) ? labels : []).some((l) => String(l).trim().toLowerCase() === 'fix');
}

const T_CALL = /(?:^|[^\w.$])t\s*\(\s*['"`]/g;
const tCalls = (lines) => lines.filter((l) => !isComment(l) && !ALWAYS_TRUE.test(l)).reduce((n, l) => n + (l.match(T_CALL) || []).length, 0);
const codeLines = (lines) => lines.filter((l) => l.trim() && !isComment(l)).length;

/* Net new checks in a diff: {total, files: {path: count}}. */
function addedChecks(diff) {
  const files = {};
  let total = 0;
  for (const f of parse(diff)) {
    let n = 0;
    if (f.file === SIM) n = tCalls(f.added) - tCalls(f.removed);
    else if (OTHER_TEST.some((re) => re.test(f.file))) n = codeLines(f.added) - codeLines(f.removed);
    if (n > 0) { files[f.file] = n; total += n; }
  }
  return { total, files };
}

const ADD = 'Add a check for the bug: a t( line in app/sim.js (or lines in another test file) that fails on the old app and passes with the fix, '
  + 'and write the before and after proof in the pull request body.';

/* check({event, title, labels, diff}) -> {ok, skipped, reasons, note} */
function check({ event, title, labels, diff }) {
  if (event !== 'pull_request') return { ok: true, skipped: true, reasons: [], note: 'not a pull request event, so there is no title or label to read (the pull request run is the gate)' };
  if (!isFixPull(title, labels)) return { ok: true, skipped: true, reasons: [], note: 'not a fix pull request (title does not start with Fix and no fix label)' };
  const text = String(diff == null ? '' : diff);
  if (!parse(text).some((f) => PLUMB.includes(f.file))) return { ok: true, skipped: true, reasons: [], note: 'a fix that does not change app/plumb.html, app/plumb.css or app/plumb.js (tooling fix)' };
  const reasons = [];
  const added = addedChecks(text);
  if (!added.total) reasons.push('This pull request is a fix that changes app/plumb.html, app/plumb.css or app/plumb.js but does not add a check. ' + ADD);
  const weaker = checkWeaker(text);
  weaker.reasons.forEach((r) => reasons.push('the tests got weaker: ' + r));
  return { ok: reasons.length === 0, skipped: false, reasons, added };
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const file = arg('--diff'); const event = arg('--event');
  if (!file || !event) { process.stderr.write('usage: node scripts/strengtheningRequired.js --diff <file|-> --event <pull_request|push> [--title <text>] [--labels <a,b>]\n'); return 2; }
  const title = arg('--title') || '';
  const labels = String(arg('--labels') || '').split(',').map((s) => s.trim()).filter(Boolean);
  let diff = '';
  if (event === 'pull_request' && isFixPull(title, labels)) {
    try { diff = fs.readFileSync(file === '-' ? 0 : file, 'utf8'); } catch (e) {
      console.log('strengthening check: FAILED');
      console.log(` - could not read the diff, so it cannot be checked: ${e.code || e.message}`);
      return 1;
    }
  }
  const r = check({ event, title, labels, diff });
  if (r.skipped) { console.log('strengthening check: skipped, ' + r.note); return 0; }
  if (r.ok) { console.log(`strengthening check: ok, the fix adds ${r.added.total} new check line${r.added.total === 1 ? '' : 's'} (${Object.keys(r.added.files).join(', ')}) and no test got weaker`); return 0; }
  console.log('strengthening check: FAILED');
  r.reasons.forEach((x) => console.log(' - ' + x));
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { check, isFixPull, addedChecks, OTHER_TEST };
