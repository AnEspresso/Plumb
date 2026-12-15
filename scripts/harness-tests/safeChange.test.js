#!/usr/bin/env node
/* Tests for scripts/safeChange.js, the script that decides whether a Claude pull request is safe
 * to merge by itself. Pure Node, no packages. Run: node scripts/harness-tests/safeChange.test.js
 *
 * The rule is default deny: only tests, scripts/ tooling and docs (*.md) can be safe, and even
 * those are unsafe when they touch money, rules, live data, a version, a threshold, or the guards.
 */
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');
const { classify } = require('../safeChange');

let fails = 0;
const t = (label, ok, extra) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + label);
  if (!ok) { fails++; if (extra) console.log('       ' + extra); }
};
const unsafe = (label, files, diff, reasonRe) => {
  const r = classify({ files, diff });
  t(`unsafe: ${label}`, r.safe === false && r.reasons.length > 0 && (!reasonRe || r.reasons.some((x) => reasonRe.test(x))), JSON.stringify(r));
};
const safe = (label, files, diff) => {
  const r = classify({ files, diff });
  t(`safe: ${label}`, r.safe === true && r.reasons.length === 0, JSON.stringify(r));
};

/* ---- the app, the service worker, rules, functions ---- */
unsafe('a file under app/', ['app/plumb.html'], '', /app\//);
unsafe('app/ next to a doc', ['README.md', 'app/sim.js'], '', /app\//);
unsafe('a nested app/ file', ['app/tour-kit/x.js'], '', /app\//);
unsafe('app/sw.js', ['app/sw.js'], '', /service worker|app\//);
unsafe('root sw.js', ['sw.js'], '', /service worker/);
unsafe('firestore.rules', ['firestore.rules'], '', /rules/);
unsafe('firestore-next.rules', ['firestore-next.rules'], '', /rules/);
unsafe('storage.rules', ['storage.rules'], '', /rules/);
unsafe('a rules file hidden in scripts/', ['scripts/extra.rules'], '', /rules/);
unsafe('the rules text copy', ['FIREBASE-rules-packets.txt'], '', /rules/);
unsafe('functions/', ['functions/index.js'], '', /functions\//);
unsafe('a functions test', ['functions/receipts.test.js'], '', /functions\//);

/* ---- money, billing, stripe, payments ---- */
unsafe('a ledger file', ['money-checks/ledger.cjs'], '', /money|ledger/);
unsafe('a money test in scripts/', ['scripts/moneyGuard.test.mjs'], '', /money/);
unsafe('a billing script', ['scripts/billing-settings.mjs'], '', /billing/);
unsafe('a billing test', ['scripts/billingSettings.test.mjs'], '', /billing/);
unsafe('a stripe doc', ['docs/stripe-notes.md'], '', /stripe/);
unsafe('a payment doc', ['docs/Payment-flow.md'], '', /payment/);
unsafe('a billing results doc', ['RESULTS-BILLING-RULES.md'], '', /billing/);

/* ---- version bump ---- */
unsafe('a version bump in the diff', ['scripts/tool.js'], '+const APP_VERSION = "2.591.0";\n', /version/);
unsafe('a package version in the diff', ['README.md'], '-  "version": "2.590.0",\n+  "version": "2.591.0",\n', /version/);
unsafe('a version line in a doc', ['TOOLS.md'], '+Current version: 2.591.0\n', /version/);
safe('a doc that says the word version', ['TOOLS.md'], '+Check the version before you merge.\n');

/* ---- workflows and the repo's own guard rails ---- */
unsafe('a workflow file', ['.github/workflows/qa.yml'], '', /\.github/);
unsafe('a new workflow file', ['.github/workflows/new.yml'], '', /\.github/);
unsafe('another file under .github', ['.github/CODEOWNERS'], '', /\.github/);
unsafe('the workflow guard test', ['scripts/workflowGuard.test.js'], '', /guard/);
unsafe('safeChange.js itself', ['scripts/safeChange.js'], '', /guard|safeChange/);
unsafe('the weakened-test detector', ['scripts/weakenedTests.js'], '', /enforce the harness rules/);
unsafe('the fix-needs-a-check gate', ['scripts/strengtheningRequired.js'], '', /enforce the harness rules/);
unsafe('the fix-needs-a-check gate test', ['scripts/harness-tests/strengtheningRequired.test.js'], '', /enforce the harness rules/);
unsafe('the weakened-test detector test', ['scripts/harness-tests/weakenedTests.test.js'], '', /enforce the harness rules/);
unsafe('the auto-merge decision script', ['scripts/autoMerge.js'], '', /enforce the harness rules/);
unsafe('the release check', ['scripts/releaseCheck.js'], '', /enforce the harness rules/);
unsafe('the bump script', ['scripts/bump.js'], '', /enforce the harness rules/);
unsafe('the release check test', ['scripts/harness-tests/releaseCheck.test.js'], '', /enforce the harness rules/);
unsafe('the suppression ratchet', ['scripts/suppressions.js'], '', /enforce the harness rules/);
unsafe('the suppression baseline (a raise must not auto-merge)', ['scripts/suppressions.baseline.json'], '', /enforce the harness rules/);
unsafe('the suppression ratchet test', ['scripts/harness-tests/suppressions.test.js'], '', /enforce the harness rules/);
unsafe('the label gate script', ['scripts/claudeIssueGate.js'], '', /enforce the harness rules/);
unsafe('the done ping script (holds the webhook secret)', ['scripts/workReadyPing.js'], '', /enforce the harness rules|secret/);
unsafe('the sweep script', ['scripts/sweepUnreported.js'], '', /enforce the harness rules/);
unsafe('safeChange.test.js itself', ['scripts/safeChange.test.js'], '', /guard|safeChange/);
unsafe('CLAUDE.md (Claude must not loosen its own rules)', ['CLAUDE.md'], '', /rules for Claude|CLAUDE/);
unsafe('a .claude/ file', ['.claude/settings.json'], '', /rules for Claude|\.claude/);

/* ---- gitleaks, qa, engines, test, coverage, mutation config and thresholds ---- */
unsafe('.gitleaks.toml', ['.gitleaks.toml'], '', /gitleaks/);
unsafe('.gitleaksignore', ['.gitleaksignore'], '', /gitleaks/);
unsafe('stryker config', ['money-checks/stryker.paper.mjs'], '', /mutation|stryker|money/);
unsafe('stryker config in scripts/', ['scripts/stryker.conf.mjs'], '', /mutation|stryker/);
unsafe('coverage config', ['.c8rc.json'], '', /coverage/);
unsafe('nyc config', ['.nycrc'], '', /coverage/);
unsafe('jest config', ['jest.config.js'], '', /test config|config/);
unsafe('vitest config', ['scripts/vitest.config.mjs'], '', /test config|config/);
unsafe('qa config', ['qa.config.json'], '', /qa/);
unsafe('an engines/ file', ['engines/run.js'], '', /engines/);
unsafe('a threshold changed in a test', ['scripts/thing.test.js'], '-const MIN_COVERAGE_THRESHOLD = 80;\n+const MIN_COVERAGE_THRESHOLD = 60;\n', /threshold/);
unsafe('a mutation break score changed', ['scripts/tool.js'], '+  break: 50,\n', /threshold/);
unsafe('a test switched off with skip', ['scripts/thing.test.js'], '+it.skip("adds up", () => {});\n', /skip|switched off/);
unsafe('a file deleted', ['scripts/old.test.js'], 'diff --git a/scripts/old.test.js b/scripts/old.test.js\ndeleted file mode 100644\n', /delet/);

/* ---- weakened tests (the path is fine, the diff is not) ---- */
const tdiff = (f, body) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1,5 +1,5 @@\n${body}`;
unsafe('a test change that deletes an assertion', ['scripts/a.test.js'], tdiff('scripts/a.test.js', "-  assert.strictEqual(a, 1);\n"), /assertion/);
unsafe('a test change that deletes a case', ['scripts/a.test.js'], tdiff('scripts/a.test.js', "-it('adds', () => {\n"), /case/);
unsafe('a test change that adds .only', ['scripts/a.test.js'], tdiff('scripts/a.test.js', "+it.only('adds', () => {\n"), /switches a test off/);
unsafe('a test change that loosens a number', ['scripts/a.test.js'], tdiff('scripts/a.test.js', "-t('enough', n >= 10);\n+t('enough', n >= 2);\n"), /lowered/);
unsafe('a deleted test file', ['scripts/a.test.js'], 'diff --git a/scripts/a.test.js b/scripts/a.test.js\ndeleted file mode 100644\n', /delet/);
safe('a test change that only adds assertions', ['scripts/a.test.js'], tdiff('scripts/a.test.js', "+t('adds', add(1, 2) === 3);\n"));
safe('a script change that removes an assert call is not a test change', ['scripts/tool.js'], tdiff('scripts/tool.js', "-  assert.ok(a);\n"));

/* ---- the standing rules for the bots ---- */
unsafe('HANDOFF.md (the standing rules Claude reads)', ['HANDOFF.md'], '', /rules for Claude|HANDOFF/);

/* ---- config and dependencies ---- */
unsafe('package.json', ['package.json'], '', /package/);
unsafe('package-lock.json', ['package-lock.json'], '', /package|lock/);
unsafe('a nested package.json', ['scripts/lib/package.json'], '', /package/);
unsafe('yarn.lock', ['yarn.lock'], '', /lock/);
unsafe('pnpm-lock.yaml', ['pnpm-lock.yaml'], '', /lock/);

/* ---- live-data tooling and secrets ---- */
unsafe('a script that heals live data', ['scripts/heal-member.mjs'], '', /live|data|firebase/);
unsafe('the firestore read script', ['scripts/firestore-read.js'], '', /live|data|firebase|firestore/);
unsafe('a script touching firebase-admin in the diff', ['scripts/tool.mjs'], "+import admin from 'firebase-admin';\n", /firebase|live/);
unsafe('a secrets script', ['scripts/walk-secrets.mjs'], '', /secret/);

/* ---- default deny ---- */
unsafe('an unknown root file', ['index.html'], '', /not on the safe list|default/);
unsafe('a root script', ['fncheck.js'], '', /not on the safe list|default/);
unsafe('an image', ['img/logo.png'], '', /not on the safe list|default/);
unsafe('no files at all', [], '', /no files/);
unsafe('an empty path in the list', ['', 'README.md'], '', /empty|not on the safe list/);
unsafe('a path that climbs out of scripts/', ['scripts/../app/plumb.html'], '', /app\//);
unsafe('a leading ./ does not hide app/', ['./app/plumb.html'], '', /app\//);
unsafe('upper case does not hide app/', ['APP/plumb.html'], '', /app\//);

/* ---- what is safe ---- */
safe('one doc', ['TOOLS.md']);
safe('docs in a folder', ['docs/alerts.md', 'README.md']);
safe('a new tooling script', ['scripts/pingRun.mjs']);
safe('a script and its test', ['scripts/pingRun.mjs', 'scripts/pingRun.test.js']);
safe('a root-level test file', ['thing.test.js']);
safe('a test folder', ['test/helpers/x.js']);
safe('a shell test', ['scripts/run.test.sh']);
safe('a doc with a harmless diff', ['TOOLS.md'], '+## New section\n+Plain words.\n');
safe('a script with a harmless diff', ['scripts/tool.js'], '+console.log("hello");\n-console.log("bye");\n');
safe('a test with new assertions', ['scripts/tool.test.js'], "+t('adds', add(1, 2) === 3);\n");

/* ---- the command line: files on stdin, diff from a file, exit code 0 safe / 1 unsafe ---- */
const cli = path.join(__dirname, '..', 'safeChange.js');
const run = (input, args) => spawnSync('node', [cli, ...(args || ['--files', '-'])], { input, encoding: 'utf8' });
const ok = run('TOOLS.md\nscripts/x.js\n');
t('cli: safe list exits 0 and prints JSON', ok.status === 0 && JSON.parse(ok.stdout).safe === true, ok.stdout + ok.stderr);
const bad = run('TOOLS.md\napp/sw.js\n');
t('cli: unsafe list exits 1 and names the reasons', bad.status === 1 && JSON.parse(bad.stdout).safe === false && JSON.parse(bad.stdout).reasons.length > 0, bad.stdout + bad.stderr);
const none = run('');
t('cli: an empty list is unsafe', none.status === 1, none.stdout + none.stderr);
const usage = spawnSync('node', [cli], { input: '', encoding: 'utf8' });
t('cli: no arguments is a usage error (exit 2), not "safe"', usage.status === 2, usage.stdout + usage.stderr);
const fs = require('fs');
const os = require('os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'safechange-'));
const diffFile = path.join(dir, 'x.diff');
fs.writeFileSync(diffFile, '+  "version": "2.591.0",\n');
const withDiff = run('TOOLS.md\n', ['--files', '-', '--diff', diffFile]);
t('cli: the diff file is read for the version check', withDiff.status === 1 && /version/.test(withDiff.stdout), withDiff.stdout + withDiff.stderr);
const missingDiff = run('TOOLS.md\n', ['--files', '-', '--diff', path.join(dir, 'nope.diff')]);
t('cli: a diff file that cannot be read is unsafe, never safe', missingDiff.status !== 0, missingDiff.stdout + missingDiff.stderr);
fs.rmSync(dir, { recursive: true, force: true });

console.log(fails ? `\nsafeChange: FAIL (${fails})` : '\nsafeChange: PASS');
process.exit(fails ? 1 : 0);
