#!/usr/bin/env node
/* Tests for scripts/strengtheningRequired.js: a pull request that fixes the app must add a check.
 * Pure Node. Run: node scripts/harness-tests/strengtheningRequired.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { check, isFixPull, addedChecks } = require('../strengtheningRequired.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const section = (file, body) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,9 +1,9 @@\n${body}`;
const APP = section('app/plumb.html', "-  const total = a + b;\n+  const total = a + b + c;\n");
const SIM_NEW = section('app/sim.js', "+  t('2.600.0: a late save keeps both edits', after === 2);\n");
const run = (o) => check(Object.assign({ event: 'pull_request', title: 'Fix the Saving stuck loop', labels: [] }, o));
const status = (r) => r.skipped ? 'skipped' : (r.ok ? 'pass' : 'fail');

/* ---- the three diffs the brief asks for ---- */
const noTest = run({ diff: APP });
t('a fix that changes plumb.html with no new check fails', status(noTest) === 'fail' && /add a check/i.test(noTest.reasons.join(' ')), JSON.stringify(noTest));
const cssOnly = run({ diff: section('app/plumb.css', "-.btn{min-height:40px;}\n+.btn{min-height:48px;}\n") });
t('a fix that changes only the app styles (plumb.css) with no new check fails too', status(cssOnly) === 'fail', JSON.stringify(cssOnly));
const jsOnly = run({ diff: section('app/plumb.js', "-  const total = a + b;\n+  const total = a + b + c;\n") });
t('a fix that changes only the app code (plumb.js) with no new check fails too', status(jsOnly) === 'fail', JSON.stringify(jsOnly));
const withT = run({ diff: APP + SIM_NEW });
t('a fix with a new t( line in sim.js passes', status(withT) === 'pass', JSON.stringify(withT));
const notFix = run({ title: 'Add a house photo to the packet', diff: APP });
t('a PR that is not a fix is skipped', status(notFix) === 'skipped', JSON.stringify(notFix));

/* ---- what makes a pull request a fix ---- */
t('title starting with Fix', isFixPull('Fix the Saving loop', []));
t('title starting with fix (lower case)', isFixPull('fix the Saving loop', []));
t('title with a version first: 2.562.0: Fix Free crews search', isFixPull('2.562.0: Fix Free crews search', []));
t('title Fixes ...', isFixPull('Fixes from the live walk', []));
t('title Fix: ...', isFixPull('Fix: the date picker', []));
t('label fix on a title that does not say fix', isFixPull('Date picker', ['fix']));
t('label Fix (capital) counts', isFixPull('Date picker', ['Fix']));
t('Fixture is not a fix', !isFixPull('Fixture data for the sim', []));
t('the word fix later in the title is not a fix', !isFixPull('Prefix and suffix cleanup', []) && !isFixPull('Billing PR 2 fix', []));
t('another label is not a fix', !isFixPull('Date picker', ['bug', 'tooling']));
t('no title and no labels is not a fix', !isFixPull('', []) && !isFixPull(undefined, undefined));
t('the label fix makes a titled-otherwise PR a gated fix', status(run({ title: 'Date picker', labels: ['fix'], diff: APP })) === 'fail');

/* ---- which fixes are gated ---- */
t('a fix that does not change plumb.html (tooling fix) is skipped', status(run({ diff: section('scripts/tool.js', "-a\n+b\n") })) === 'skipped');
t('a fix that only changes sw.js is skipped (plumb.html is the source)', status(run({ diff: section('app/p.html', "-a\n+b\n") + section('app/sw.js', "-a\n+b\n") })) === 'skipped');
t('on a push event there is no title or label, so it is skipped with a note', (() => { const r = run({ event: 'push', title: '', labels: [], diff: APP }); return status(r) === 'skipped' && /pull request/i.test(r.note || ''); })());
t('an empty diff is skipped', status(run({ diff: '' })) === 'skipped');

/* ---- what counts as a new check ---- */
const simSec = (body) => section('app/sim.js', body);
t('net new t( line in sim.js counts', addedChecks(simSec("+t('a', x);\n")).total === 1);
t('two new t( lines count two', addedChecks(simSec("+t('a', x);\n+  t(\"b\", y);\n")).total === 2);
t('a moved t( line (same line removed and added) is not new', addedChecks(simSec("-t('a', x);\n+t('a', x);\n")).total === 0);
t('a t( line only reworded is not new', status(run({ diff: APP + simSec("-t('a', x);\n+t('a, reworded', x);\n") })) === 'fail');
t('two removed and three added is one net new', addedChecks(simSec("-t('a', x);\n-t('b', x);\n+t('a', x);\n+t('b', x);\n+t('c', x);\n")).total === 1);
t('a t( line that is a comment does not count', addedChecks(simSec("+// t('a', x);\n+/* t('b', y) */\n")).total === 0);
t('a t( check made always true does not count', addedChecks(simSec("+t('a', true);\n")).total === 0);
t('a call that only ends in t( (like set(\'x\') or split(\'a\')) does not count', addedChecks(simSec("+  set('a', x);\n+  const p = s.split('a');\n+  assert('a');\n")).total === 0);
t('a t( check after a statement on the same line counts', addedChecks(simSec("+if(x)t('late save', y===2);\n")).total === 1);
t('whitespace-only change does not count', addedChecks(simSec("+   \n+\n")).total === 0);
t('a fix that only touches sim.js setup (no t( line) fails', status(run({ diff: APP + simSec("+const helper = 1;\n") })) === 'fail');
t('sim.js net removing checks does not count as adding', addedChecks(simSec("-t('a', x);\n-t('b', x);\n+t('c', x);\n")).total === 0);

const other = (file, body) => run({ diff: APP + section(file, body) });
t('added lines in scripts/**/*.test.js count', status(other('scripts/harness-tests/x.test.js', "+t('new', f() === 1);\n")) === 'pass');
t('added lines in scripts/*.test.mjs count', status(other('scripts/billingSettings.test.mjs', "+assert.equal(a, 1);\n")) === 'pass');
t('added lines in functions/*.test.js count', status(other('functions/billing.test.js', "+  assert.strictEqual(a, 1);\n")) === 'pass');
t('added lines in app/breakit.js count', status(other('app/breakit.js', "+const NEW = /Job cost/;\n")) === 'pass');
t('added lines in app/moneyflows.js count', status(other('app/moneyflows.js', "+  chk('credit stays', x);\n")) === 'pass');
t('added lines in an app/*test* file count', status(other('app/foo.test.js', "+t('x', y);\n")) === 'pass');
t('added comment lines in another test file do not count', status(other('scripts/a.test.js', "+// this checks the thing\n+# note\n")) === 'fail');
t('added lines in a non-test file do not count', status(other('scripts/tool.js', "+const x = 1;\n")) === 'fail');
t('added lines in app/qa-copy.js are not on the list, so they do not count', status(other('app/qa-copy.js', "+const x = 1;\n")) === 'fail');
t('lines only removed from another test file do not count', status(other('scripts/a.test.js', "-assert.ok(a);\n+assert.ok(a);\n")) === 'fail');

/* ---- the weaker check still applies to a fix ---- */
const weak = run({ diff: APP + SIM_NEW + section('scripts/a.test.js', "-  assert.strictEqual(add(1, 2), 3);\n-  assert.ok(b);\n+  assert.ok(b);\n") });
t('a fix with a new check that also weakens another test fails, with the reason', status(weak) === 'fail' && weak.reasons.some((x) => /assertion/.test(x) && /scripts\/a\.test\.js/.test(x)), JSON.stringify(weak));
const weak2 = run({ diff: APP + section('scripts/a.test.js', "+t('x', y);\n+it.skip('z', () => {\n") });
t('a fix whose only new test lines switch a test off fails', status(weak2) === 'fail' && weak2.reasons.some((x) => /switch/.test(x)), JSON.stringify(weak2));

/* ---- the message tells the person what to do ---- */
t('the failure names the fix and where to add the check', /sim\.js/.test(noTest.reasons.join(' ')) && /before/i.test(noTest.reasons.join(' ')), JSON.stringify(noTest));

/* ---- the command line, as the workflow runs it ---- */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strength-'));
const diffFile = path.join(dir, 'pr.diff');
const cli = (diff, args) => { fs.writeFileSync(diffFile, diff); const r = cp.spawnSync('node', [path.join(__dirname, '..', 'strengtheningRequired.js'), '--diff', diffFile].concat(args), { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
let r = cli(APP, ['--event', 'pull_request', '--title', 'Fix the loop', '--labels', '']);
t('cli: a fix with no check exits 1 and says FAILED', r.code === 1 && /FAILED/.test(r.out), r.out);
r = cli(APP + SIM_NEW, ['--event', 'pull_request', '--title', 'Fix the loop', '--labels', 'bug,fix']);
t('cli: a fix with a new check exits 0', r.code === 0 && /ok/.test(r.out), r.out);
r = cli(APP, ['--event', 'pull_request', '--title', 'Add a thing', '--labels', 'tooling']);
t('cli: a non-fix exits 0 and says skipped', r.code === 0 && /skipped/.test(r.out), r.out);
r = cli(APP, ['--event', 'pull_request', '--title', 'Add a thing', '--labels', 'fix']);
t('cli: the fix label alone gates it', r.code === 1, r.out);
r = cli(APP, ['--event', 'push']);
t('cli: a push event is skipped', r.code === 0 && /skipped/.test(r.out), r.out);
r = cli(APP, ['--event', 'pull_request', '--title', 'Fix $(touch /tmp/strength-pwned) `x` "q" \'z\'', '--labels', '']);
t('cli: a hostile title is only text', r.code === 1 && !fs.existsSync('/tmp/strength-pwned'), r.out);
r = cp.spawnSync('node', [path.join(__dirname, '..', 'strengtheningRequired.js')], { encoding: 'utf8' });
t('cli: no arguments is a usage error (exit 2)', r.status === 2, r.stdout + r.stderr);
r = cp.spawnSync('node', [path.join(__dirname, '..', 'strengtheningRequired.js'), '--diff', path.join(dir, 'missing.diff'), '--event', 'pull_request', '--title', 'Fix x'], { encoding: 'utf8' });
t('cli: an unreadable diff on a fix fails closed (exit 1)', r.status === 1, r.stdout + r.stderr);
fs.rmSync(dir, { recursive: true, force: true });

console.log(fails ? `\nstrengtheningRequired tests: FAIL (${fails})` : '\nstrengtheningRequired tests: PASS');
process.exit(fails ? 1 : 0);
