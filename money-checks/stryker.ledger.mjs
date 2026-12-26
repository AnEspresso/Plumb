/* Mutation test of the app's ledger (the functions listed in money-checks/ledger.cjs, inside app/plumb.js): Stryker
   plants one bug at a time in those functions only and runs the money flows on the real app (app/moneyflows.js).
   A planted bug the flows do not catch "survives" and is listed by money-checks/mutation-report.cjs. Report only: a low
   score does not fail CI. The app itself is never changed; Stryker works on a copy in its sandbox.
   Run: npx stryker run money-checks/stryker.ledger.mjs   (reports: $MONEY_REPORTS, default <tmp>/money-mutation)
   Part of it: MONEY_LEDGER_SLICE=1..4 (the nightly run, money.yml) or MONEY_LEDGER_ONLY=name,name (by hand). */
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { mutateRanges, pickedNames } = require('./ledger.cjs');
const out = process.env.MONEY_REPORTS || path.join(os.tmpdir(), 'money-mutation');
const workers = Number(process.env.MONEY_MUTATION_CONCURRENCY || Math.max(1, Math.min(4, os.cpus().length - 1)));
export default {
  testRunner: 'command',
  /* short quiet windows, and stop at the first failed check. ledger-replay.cjs times the first replay on this machine and
     counts a run that spins or hangs past three times that as caught. It fails the first run, and so the job, unless correct
     replays pass that limit side by side: four of them, or as many as there are workers if that is more. */
  commandRunner: { command: 'MONEY_TICK=5 MONEY_QUIET=5 MONEY_SETTLE_MAX=600 MONEY_BAIL=1 node money-checks/ledger-replay.cjs ' + Math.max(4, workers) },
  mutate: mutateRanges(pickedNames(process.env)),
  ignorePatterns: ['**', '!app/plumb.html', '!app/plumb.css', '!app/plumb.js', '!app/appfile.js', '!app/moneyflows.js', '!money-checks/ledger-replay.cjs', '!scripts/netfake.cjs', '!functions/lib/**', '!package.json'],
  /* text in these functions is screen wording, which the copy checks own; the money is in the numbers and the logic */
  mutator: { excludedMutations: ['StringLiteral'] },
  coverageAnalysis: 'off',
  reporters: ['clear-text', 'json', 'progress'],
  /* a slice writes ledger-<n>.json; money-checks/mutation-merge.mjs joins the four into ledger.json */
  jsonReporter: { fileName: path.join(out, process.env.MONEY_LEDGER_SLICE ? 'ledger-' + process.env.MONEY_LEDGER_SLICE + '.json' : 'ledger.json') },
  clearTextReporter: { allowColor: false, logTests: false, maxTestsToLog: 0 },
  thresholds: { high: 90, low: 75, break: null },
  concurrency: workers,
  tempDirName: path.join(out, 'sandbox-ledger'),
  cleanTempDir: 'always',
  /* only a backstop: Stryker adds 1.5 times the whole first run (the timed replay and the ones side by side), so its own limit is
     past the measured one */
  timeoutMS: 30000,
  dryRunTimeoutMinutes: 3,
};
