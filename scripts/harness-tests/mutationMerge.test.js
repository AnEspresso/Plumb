#!/usr/bin/env node
/* The nightly ledger mutation run is cut into slices and joined again (scripts/lib/mutationMerge.js): no joined report
 * unless every planted bug ran in exactly one slice. And the slice jobs report without blocking, like the job they came from.
 * Pure Node. Run: node scripts/harness-tests/mutationMerge.test.js
 */
'use strict';
const { merge } = require('../lib/mutationMerge.js');
const { isReportOnly } = require('../lib/reportOnly.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const FILE = 'app/plumb.js';
const spans = [{ name: 'a', startLine: 10, endLine: 12 }, { name: 'b', startLine: 20, endLine: 20 }, { name: 'c', startLine: 30, endLine: 31 }];
const bug = (line, column, extra) => Object.assign({ mutatorName: 'ArithmeticOperator', replacement: 'x - y', location: { start: { line, column }, end: { line, column: column + 3 } } }, extra || {});
const planted = [bug(10, 1), bug(11, 5), bug(20, 2), bug(30, 3), bug(31, 4)];
const rep = (mutants, source) => ({ schemaVersion: '1', files: { [FILE]: { language: 'javascript', source: source || 'src', mutants: mutants.map((m, i) => Object.assign({ id: String(i), status: 'Killed' }, m)) } } });
const slices = [['a'], ['b', 'c']];
const good = () => [rep([planted[0], planted[1]]), rep([planted[2], planted[3], planted[4]])];
const run = (o) => merge(Object.assign({ file: FILE, spans, slices, planted, reports: good() }, o));
const says = (o, re) => { const r = run(o); return r.report === null && r.problems.some((p) => re.test(p)); };

const ok = run({});
const all = ok.report ? ok.report.files[FILE].mutants : [];
t('good slices join into one report with every planted bug and its own id', ok.problems.length === 0 && all.length === 5 && new Set(all.map((m) => m.id)).size === 5, ok.problems.join(' | '));
t('a function in no slice is refused', says({ slices: [['a'], ['b']] }, /c is in 0 slices/));
t('a function in two slices is refused', says({ slices: [['a'], ['a', 'b', 'c']] }, /a is in 2 slices/));
t('a slice with no report is refused', says({ reports: [good()[0], null] }, /slice 2 left no report/));
t('a planted bug missing from its slice is refused', says({ reports: [rep([planted[0]]), good()[1]] }, /1 missing, 0 twice/));
t('a planted bug run twice is refused', says({ reports: [rep([planted[0], planted[1], planted[1]]), good()[1]] }, /0 missing, 1 twice/));
t('a bug outside the slice\'s own functions is refused', says({ reports: [rep([planted[0], planted[1], planted[2]]), good()[1]] }, /slice 1 has 1 planted bug\(s\) outside/));
t('a bug that never ran is refused', says({ reports: [rep([planted[0], bug(11, 5, { status: 'Pending' })]), good()[1]] }, /never ran/));
t('a slice that tested a different copy of the app is refused', says({ reports: [good()[0], rep([planted[2], planted[3], planted[4]], 'other')] }, /different copy/));
t('nothing planted is refused', says({ planted: [], reports: [rep([]), rep([])] }, /no planted bug/));

for (const name of ['mutation', 'Money checks / mutation', 'mutation slice 2 of 4', 'Money checks / mutation slice 4 of 4', 'mutation slice ${{ matrix.slice }} of 4']) t('report only, never blocks: ' + name, isReportOnly(name));
for (const name of ['flows', 'types', 'guard', 'engines', 'ritual', 'mutation slice', 'mutation slice 1 of 4 and more']) t('still counts: ' + name, !isReportOnly(name));

console.log(fails ? '\nmutationMerge tests: FAIL (' + fails + ')' : '\nmutationMerge tests: PASS');
process.exit(fails ? 1 : 0);
