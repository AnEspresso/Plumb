#!/usr/bin/env node
/* Does this pull request make the tests weaker?  Used by safeChange.js: a test-only change that deletes
 * checks is exactly the kind of change that must not merge by itself.
 *
 * For every TEST file in a unified diff it flags, with the file name in the reason:
 *   - fewer assertion lines than before (assert/expect/t(...) checks, shell pass/fail lines);
 *   - fewer test cases than before (it/test/describe/t(...) lines), or a deleted test file;
 *   - a test switched off: .skip .only .todo, xit/xdescribe/xtest, a shell "exit 0" added;
 *   - a check made always true (t('x', true), assert(true));
 *   - a number made looser: a minimum lowered, a maximum, tolerance or timeout raised, or any expected
 *     number changed in an equality check (changing what a test expects needs a human).
 * It is a plain-text check: it cannot see a check weakened in meaning (assert.strictEqual(a, b) turned
 * into assert.ok(a)). That is what review is for; the point is to catch the cheap, silent moves.
 *
 *   node scripts/weakenedTests.js --diff <file|->     prints {"weakened":bool,"reasons":[...]}; exit 0 fine, 1 weaker
 */
'use strict';
const fs = require('fs');

const TEST_FILE = [/\.test\.[a-z]+$/i, /\.spec\.[a-z]+$/i, /(^|\/)(test|tests|__tests__)\//i, /(^|\/)[^/]*-tests\//i];
const isTestFile = (f) => TEST_FILE.some((re) => re.test(String(f || '')));

const isComment = (l) => /^\s*(\/\/|#|\*|\/\*|<!--)/.test(l);
const ASSERT = /(\bassert(\.\w+)?\s*\(|\bexpect\s*\(|(^|[^\w.])t\s*\(\s*['"`]|\b(ok|strictEqual|deepStrictEqual|deepEqual|equal|notEqual|throws|rejects)\s*\(|(^|\s)(pass|fail)\s+["'$]|\b(pass|fail)\s*\()/;
const CASE = /^\s*((it|test|describe)\s*\(|t\s*\(\s*['"`])/;
const SWITCHED_OFF = /(\b(it|test|describe|t)\.(skip|only|todo)\b|\bx(it|describe|test)\s*\()/;
const ALWAYS_TRUE = /(\bt\s*\(\s*['"`][^'"`]*['"`]\s*,\s*(true|1|!0)\s*\)|\bassert(\.ok)?\s*\(\s*(true|1)\s*\)|\bexpect\s*\(\s*true\s*\)\s*\.toBe\s*\(\s*true\s*\))/;
const NUM = /-?\d+(?:\.\d+)?/g;

function parse(diff) {
  const files = [];
  let cur = null;
  for (const line of String(diff == null ? '' : diff).split('\n')) {
    const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (m) { cur = { file: m[2], deleted: false, added: [], removed: [] }; files.push(cur); continue; }
    if (!cur) continue;
    if (/^deleted file mode/.test(line)) { cur.deleted = true; continue; }
    if (/^(\+\+\+|---) /.test(line)) continue;
    if (line.startsWith('+')) cur.added.push(line.slice(1));
    else if (line.startsWith('-')) cur.removed.push(line.slice(1));
  }
  return files;
}

const count = (lines, re) => lines.filter((l) => !isComment(l) && re.test(l)).length;
const nums = (l) => (l.match(NUM) || []).map(Number);
const skeleton = (l) => l.replace(NUM, '#').trim();

/* Is the move from `from` to `to` on this line a looser number? Returns a reason or ''. */
function looser(line, from, to) {
  if (from === to) return '';
  if (/(?<![=-])>=?/.test(line)) return to < from ? 'a minimum was lowered' : '';
  if (/(?<!<)<=?(?![<\/])/.test(line)) return to > from ? 'a maximum was raised' : '';
  if (/(min|threshold|coverage|score|break|least)/i.test(line)) return to < from ? 'a minimum or threshold was lowered' : '';
  if (/(max|limit|tolerance|epsilon|delta|timeout|retries|retry|allow|slack)/i.test(line)) return to > from ? 'a limit, tolerance or timeout was raised' : '';
  if (ASSERT.test(line) || /===?/.test(line)) return 'an expected number in a check was changed';
  return '';
}

function check(diff) {
  const reasons = [];
  for (const f of parse(diff)) {
    if (!isTestFile(f.file)) continue;
    const why = (msg) => reasons.push(`${f.file}: ${msg}`);
    if (f.deleted) why('the test file is deleted');
    const ra = count(f.removed, ASSERT); const aa = count(f.added, ASSERT);
    if (ra > aa) why(`removes ${ra - aa} assertion line${ra - aa === 1 ? '' : 's'} (${ra} removed, ${aa} added)`);
    const rc = count(f.removed, CASE); const ac = count(f.added, CASE);
    if (rc > ac) why(`removes ${rc - ac} test case${rc - ac === 1 ? '' : 's'} (${rc} removed, ${ac} added)`);
    f.added.filter((l) => !isComment(l) && SWITCHED_OFF.test(l)).forEach((l) => why(`switches a test off (skip, only or todo): ${l.trim().slice(0, 80)}`));
    if (/\.(sh|bash)$/.test(f.file) && f.added.some((l) => /^\s*exit\s+0\b/.test(l))) why('adds an early "exit 0", so the rest of the test may not run');
    f.added.filter((l) => !isComment(l) && ALWAYS_TRUE.test(l)).forEach((l) => why(`makes a check always true: ${l.trim().slice(0, 80)}`));
    // Numbers: pair each removed line with an added line that differs only in its numbers.
    const pool = f.added.filter((l) => !isComment(l)).map((l) => ({ l, used: false, sk: skeleton(l) }));
    for (const r of f.removed.filter((l) => !isComment(l))) {
      const sk = skeleton(r);
      if (!/#/.test(sk)) continue;
      const p = pool.find((x) => !x.used && x.sk === sk && x.l !== r);
      if (!p) continue;
      p.used = true;
      const a = nums(r); const b = nums(p.l);
      for (let i = 0; i < a.length; i++) {
        const m = looser(p.l, a[i], b[i]);
        if (m) { why(`${m} (${a[i]} to ${b[i]}): ${p.l.trim().slice(0, 80)}`); break; }
      }
    }
  }
  const unique = [...new Set(reasons)];
  return { weakened: unique.length > 0, reasons: unique };
}

function main(argv) {
  const i = argv.indexOf('--diff');
  if (i < 0 || !argv[i + 1]) { process.stderr.write('usage: node scripts/weakenedTests.js --diff <file|->\n'); return 2; }
  let text;
  try { text = fs.readFileSync(argv[i + 1] === '-' ? 0 : argv[i + 1], 'utf8'); } catch (e) {
    process.stdout.write(JSON.stringify({ weakened: true, reasons: [`could not read the diff, so it cannot be checked: ${e.code || e.message}`] }) + '\n');
    return 1;
  }
  const r = check(text);
  process.stdout.write(JSON.stringify(r) + '\n');
  return r.weakened ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { check, isTestFile, parse, isComment, ALWAYS_TRUE };
