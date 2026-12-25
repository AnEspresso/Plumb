/* money-checks/mutation-merge.mjs <reports folder>: joins ledger-1.json .. ledger-4.json (the nightly slices, money.yml)
   into ledger.json, which money-checks/mutation-report.cjs then scores as one run. It counts the planted bugs itself,
   with Stryker's own instrumenter over the whole ledger, so a slice cannot drop one quietly. It exits 1, and writes no
   ledger.json, unless scripts/lib/mutationMerge.js finds every bug exactly once. */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { Instrumenter } from '@stryker-mutator/instrumenter';
import config from './stryker.ledger.mjs';

const require = createRequire(import.meta.url);
const { LEDGER, SLICES, ledgerSpans } = require('./ledger.cjs');
const { merge } = require('../scripts/lib/mutationMerge.js');

const FILE = 'app/plumb.js';

/* every bug the config plants over the whole ledger, with lines and columns from 1 like a report's */
export async function plantedBugs() {
  const content = fs.readFileSync(path.join(path.dirname(require.resolve('./ledger.cjs')), '..', FILE), 'utf8');
  const lines = content.split('\n');
  const spans = ledgerSpans(undefined, LEDGER);
  const mutate = spans.map((s) => ({ start: { line: s.startLine - 1, column: 0 }, end: { line: s.endLine - 1, column: lines[s.endLine - 1].length } }));
  const quiet = { debug() {}, info() {}, warn() {}, isDebugEnabled: () => false };
  const r = await new Instrumenter(quiet).instrument([{ name: FILE, content, mutate }], { excludedMutations: config.mutator.excludedMutations, ignorers: [], plugins: null });
  const from1 = (p) => ({ line: p.line + 1, column: p.column + 1 });
  return { spans, planted: r.mutants.map((m) => ({ mutatorName: m.mutatorName, replacement: m.replacement, location: { start: from1(m.location.start), end: from1(m.location.end) } })) };
}

const dir = process.argv[2];
if (!dir) { console.error('usage: node money-checks/mutation-merge.mjs <reports folder>'); process.exit(2); }
const reports = SLICES.map((_, k) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'ledger-' + (k + 1) + '.json'), 'utf8')); } catch (e) { console.log('cannot read ledger-' + (k + 1) + '.json: ' + e.message); return null; }
});
const { spans, planted } = await plantedBugs();
const r = merge({ file: FILE, spans, slices: SLICES, planted, reports });
if (r.problems.length) { r.problems.forEach((p) => console.log('x ' + p)); process.exit(1); }
fs.writeFileSync(path.join(dir, 'ledger.json'), JSON.stringify(r.report));
console.log('ok: ' + SLICES.length + ' slices, ' + planted.length + ' planted bugs, each in exactly one, joined into ledger.json');
