#!/usr/bin/env node
/* Tests for scripts/weakenedTests.js: does a pull request's diff of test files make the tests weaker?
 * (Fewer assertions, fewer cases, a test switched off, a looser number.) Pure Node.
 * Run: node scripts/harness-tests/weakenedTests.test.js
 */
'use strict';
const { check, isTestFile } = require('../weakenedTests.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };
const diff = (file, body) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,9 +1,9 @@\n${body}`;
const flagged = (label, file, body, re) => { const r = check(diff(file, body)); t(`weaker: ${label}`, r.weakened === true && r.reasons.some((x) => re.test(x)), JSON.stringify(r)); };
const fine = (label, file, body) => { const r = check(diff(file, body)); t(`fine: ${label}`, r.weakened === false && r.reasons.length === 0, JSON.stringify(r)); };

/* ---- which files are tests ---- */
t('test files are recognised', ['a.test.js', 'scripts/x.test.mjs', 'claude-launch.test.sh', 'test/h.js', 'tests/x.js', '__tests__/a.js', 'a.spec.ts', 'scripts/harness-tests/x.test.js'].every(isTestFile));
t('other files are not tests', !['app/plumb.html', 'scripts/tool.js', 'README.md', 'latest.js'].some(isTestFile));

/* ---- removed assertions ---- */
flagged('an assert line removed', 'scripts/a.test.js', "-  assert.strictEqual(add(1, 2), 3);\n   console.log('x');\n", /assertion/);
flagged('an expect line removed', 'scripts/a.test.js', "-  expect(total).toBe(10);\n", /assertion/);
flagged("a t('...') check removed", 'scripts/a.test.js', "-t('adds', add(1, 2) === 3);\n", /assertion|case/);
flagged('a shell pass/fail check removed', 'x.test.sh', '-if [[ "$a" == "1" ]]; then pass "one"; else fail "one"; fi\n', /assertion|case/);
flagged('two assertions replaced by one', 'scripts/a.test.js', "-  assert.ok(a);\n-  assert.ok(b);\n+  assert.ok(a);\n", /assertion/);
fine('an assertion replaced by another (same count)', 'scripts/a.test.js', "-  assert.strictEqual(a, 'x');\n+  assert.strictEqual(a, 'y');\n");
fine('an assertion moved (same count)', 'scripts/a.test.js', "-  assert.ok(a);\n+  assert.ok(a);\n");
fine('assertions added', 'scripts/a.test.js', "+  assert.ok(c);\n+  assert.ok(d);\n");
fine('a comment removed', 'scripts/a.test.js', "-// this checks the thing\n+// this checks the thing well\n");
fine('a plain helper line removed', 'scripts/a.test.js', "-  const x = 1;\n");

/* ---- removed cases ---- */
flagged('an it() case removed', 'scripts/a.test.js', "-it('adds up', () => {\n-  doThing();\n-});\n", /case/);
flagged('a test() case removed', 'scripts/a.test.js', "-test('adds up', () => {\n", /case/);
flagged('a describe() removed', 'scripts/a.test.js', "-describe('sums', () => {\n", /case/);
fine('a case renamed (same count)', 'scripts/a.test.js', "-it('adds up', () => {\n+it('adds numbers up', () => {\n");
fine('a case added', 'scripts/a.test.js', "+it('also subtracts', () => {\n");

/* ---- switched off ---- */
flagged('it.skip added', 'scripts/a.test.js', "+it.skip('adds up', () => {\n", /switch|skip/);
flagged('test.only added', 'scripts/a.test.js', "+test.only('adds up', () => {\n", /switch|only/);
flagged('describe.skip added', 'scripts/a.test.js', "+describe.skip('sums', () => {\n", /skip/);
flagged('xit added', 'scripts/a.test.js', "+xit('adds up', () => {\n", /skip|switch/);
flagged('xdescribe added', 'scripts/a.test.js', "+xdescribe('sums', () => {\n", /skip|switch/);
flagged('it.todo added', 'scripts/a.test.js', "+it.todo('adds up');\n", /skip|switch|todo/);
flagged('a shell test skipped with return/exit early', 'x.test.sh', "+exit 0  # skip the rest\n", /switch|skip|early/);
flagged('t() turned into a comment', 'scripts/a.test.js', "-t('adds', add(1, 2) === 3);\n+// t('adds', add(1, 2) === 3);\n", /assertion|case/);
flagged('an assertion made always true', 'scripts/a.test.js', "-t('adds', add(1, 2) === 3);\n+t('adds', true);\n", /always true|assertion|weak/);
fine('the word skip in a string', 'scripts/a.test.js', "+t('skips nothing', run('skip-this') === 1);\n");

/* ---- looser numbers ---- */
flagged('a minimum lowered (>=)', 'scripts/a.test.js', "-t('enough', count >= 10);\n+t('enough', count >= 3);\n", /lowered|raised/);
flagged('a minimum lowered (>)', 'scripts/a.test.js', "-t('enough', count > 10);\n+t('enough', count > 9);\n", /lowered|raised/);
flagged('a maximum raised (<=)', 'scripts/a.test.js', "-t('fast', ms <= 100);\n+t('fast', ms <= 5000);\n", /lowered|raised/);
flagged('a maximum raised (<)', 'scripts/a.test.js', "-t('fast', ms < 100);\n+t('fast', ms < 101);\n", /lowered|raised/);
flagged('a coverage threshold lowered', 'scripts/a.test.js', "-const MIN_COVERAGE = 90;\n+const MIN_COVERAGE = 70;\n", /lowered|raised/);
flagged('a tolerance widened', 'scripts/a.test.js', "-const TOLERANCE = 0.01;\n+const TOLERANCE = 0.5;\n", /lowered|raised/);
flagged('a timeout lengthened', 'scripts/a.test.js', "-const TIMEOUT = 1000;\n+const TIMEOUT = 60000;\n", /lowered|raised/);
flagged('an expected number changed in an equality check', 'scripts/a.test.js', "-  assert.strictEqual(total, 100);\n+  assert.strictEqual(total, 99);\n", /expected number/);
flagged('an equality check with === changed', 'scripts/a.test.js', "-t('total', total === 100);\n+t('total', total === 90);\n", /expected number/);
fine('a minimum raised', 'scripts/a.test.js', "-t('enough', count >= 3);\n+t('enough', count >= 10);\n");
fine('a maximum lowered', 'scripts/a.test.js', "-t('fast', ms <= 5000);\n+t('fast', ms <= 100);\n");
fine('a timeout shortened', 'scripts/a.test.js', "-const TIMEOUT = 60000;\n+const TIMEOUT = 1000;\n");
fine('a number in plain data', 'scripts/a.test.js', "-const rows = [1, 2, 3];\n+const rows = [1, 2, 4];\n");

/* ---- scope and edges ---- */
fine('the same removals in a non-test file are not this check\'s business', 'scripts/tool.js', "-  assert.ok(a);\n-it('x', () => {\n");
fine('docs are not tests', 'TOOLS.md', "-  expect(total).toBe(10);\n");
t('an empty diff is not weaker', check('').weakened === false);
t('a deleted test file is weaker (cases and assertions gone)', (() => {
  const r = check('diff --git a/scripts/a.test.js b/scripts/a.test.js\ndeleted file mode 100644\n--- a/scripts/a.test.js\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-t(\'a\', 1 === 1);\n-t(\'b\', 2 === 2);\n');
  return r.weakened === true && r.reasons.some((x) => /delet/.test(x));
})());
t('two files: only the test file is judged', (() => {
  const r = check(diff('scripts/tool.js', "-  assert.ok(a);\n") + diff('scripts/a.test.js', "-  assert.ok(a);\n"));
  return r.weakened === true && r.reasons.every((x) => /a\.test\.js/.test(x));
})());
t('reasons name the file', check(diff('scripts/a.test.js', "-  assert.ok(a);\n")).reasons[0].startsWith('scripts/a.test.js'));
t('a rename of a test file with the same content is fine', check('diff --git a/a.test.js b/b.test.js\nsimilarity index 100%\nrename from a.test.js\nrename to b.test.js\n').weakened === false);
t('a file that is not a string or undefined does not throw', check(undefined).weakened === false && check(null).weakened === false);

console.log(fails ? `\nweakenedTests: FAIL (${fails})` : '\nweakenedTests: PASS');
process.exit(fails ? 1 : 0);
