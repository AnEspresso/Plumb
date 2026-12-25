/* Joins the reports of the nightly ledger mutation slices into one, and proves nothing was lost on the way
 * (money-checks/mutation-merge.mjs reads the files; this is the logic, pure Node, tested by
 * scripts/harness-tests/mutationMerge.test.js).
 *
 * It refuses unless: every ledger function is in exactly one slice; every slice left a report; each report holds only
 * bugs inside its own slice's functions; and the reports together hold exactly the planted bugs, each one once.
 */
'use strict';

/* One planted bug, named by where it is and what it changes. Lines and columns start at 1, as in a Stryker report. */
const keyOf = (m) => [m.location.start.line, m.location.start.column, m.location.end.line, m.location.end.column, m.mutatorName, m.replacement].join('|');

/* o: { file: 'app/plumb.js', spans: [{name,startLine,endLine}] for the whole ledger, slices: [[name]], planted: [mutant],
 *      reports: [the parsed report of slice 1..N, or null when it left none] }.  Returns { problems, report }. */
function merge(o) {
  const problems = [];
  const { file, spans, slices, planted, reports } = o;
  for (const s of spans) {
    const n = slices.reduce((a, names) => a + names.filter((x) => x === s.name).length, 0);
    if (n !== 1) problems.push(s.name + ' is in ' + n + ' slices, not 1');
  }
  if (!planted.length) problems.push('no planted bug was counted');
  const want = new Map();
  for (const m of planted) want.set(keyOf(m), (want.get(keyOf(m)) || 0) + 1);
  const got = new Map();
  const mutants = [];
  let base = null, source = null;
  slices.forEach((names, k) => {
    const rep = reports[k];
    const fr = rep && rep.files && rep.files[file];
    if (!fr) { problems.push('slice ' + (k + 1) + ' left no report of ' + file); return; }
    if (Object.keys(rep.files).length !== 1) problems.push('slice ' + (k + 1) + ' planted bugs outside ' + file);
    if (source === null) { base = rep; source = fr.source; }
    else if (fr.source !== source) problems.push('slice ' + (k + 1) + ' tested a different copy of ' + file);
    const mine = spans.filter((s) => names.includes(s.name));
    let outside = 0, unrun = 0;
    for (const m of fr.mutants || []) {
      if (!mine.some((s) => m.location.start.line >= s.startLine && m.location.end.line <= s.endLine)) outside++;
      if (m.status === 'Pending') unrun++;
      got.set(keyOf(m), (got.get(keyOf(m)) || 0) + 1);
      mutants.push(Object.assign({}, m, { id: (k + 1) + '-' + m.id }));
    }
    if (outside) problems.push('slice ' + (k + 1) + ' has ' + outside + ' planted bug(s) outside its own functions');
    if (unrun) problems.push('slice ' + (k + 1) + ' has ' + unrun + ' planted bug(s) that never ran');
  });
  let missing = 0, extra = 0;
  for (const k of new Set([...want.keys(), ...got.keys()])) {
    const d = (got.get(k) || 0) - (want.get(k) || 0);
    if (d < 0) missing -= d; else extra += d;
  }
  if (missing || extra) problems.push('the slices hold ' + mutants.length + ' planted bugs, ' + planted.length + ' were planted: ' + missing + ' missing, ' + extra + ' twice or unexpected');
  if (problems.length) return { problems, report: null };
  return { problems, report: Object.assign({}, base, { files: { [file]: Object.assign({}, base.files[file], { mutants }) } }) };
}

module.exports = { merge, keyOf };
