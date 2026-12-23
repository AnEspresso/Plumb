/* Mutation test of the app's ledger (the functions listed in money-checks/ledger.cjs, inside app/plumb.js): Stryker
   plants one bug at a time in those functions only and runs the money flows on the real app (app/moneyflows.js).
   A planted bug the flows do not catch "survives" and is listed by money-checks/mutation-report.cjs. Report only: a low
   score does not fail CI. The app itself is never changed; Stryker works on a copy in its sandbox.
   Run: npx stryker run money-checks/stryker.ledger.mjs   (reports: $MONEY_REPORTS, default <tmp>/money-mutation) */
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { mutateRanges } = require('./ledger.cjs');
const out = process.env.MONEY_REPORTS || path.join(os.tmpdir(), 'money-mutation');
export default {
  testRunner: 'command',
  /* short quiet windows, stop at the first failed check, and a run that spins or hangs past 45 s counts as caught:
     about 10 s a run instead of 20, and no 45 s Stryker timeouts */
  commandRunner: { command: 'MONEY_TICK=5 MONEY_QUIET=5 MONEY_SETTLE_MAX=600 MONEY_BAIL=1 MONEY_DEADLINE_MS=45000 node app/moneyflows.js' },
  mutate: process.env.MONEY_LEDGER_ONLY ? mutateRanges().filter(r => process.env.MONEY_LEDGER_ONLY.split(',').some(x => r === x)) : mutateRanges(),
  ignorePatterns: ['**', '!app/plumb.html', '!app/plumb.css', '!app/plumb.js', '!app/appfile.js', '!app/moneyflows.js', '!scripts/netfake.cjs', '!functions/lib/**', '!package.json'],
  /* text in these functions is screen wording, which the copy checks own; the money is in the numbers and the logic */
  mutator: { excludedMutations: ['StringLiteral'] },
  coverageAnalysis: 'off',
  reporters: ['clear-text', 'json', 'progress'],
  jsonReporter: { fileName: path.join(out, 'ledger.json') },
  clearTextReporter: { allowColor: false, logTests: false, maxTestsToLog: 0 },
  thresholds: { high: 90, low: 75, break: null },
  concurrency: Number(process.env.MONEY_MUTATION_CONCURRENCY || Math.max(1, Math.min(4, os.cpus().length - 1))),
  tempDirName: path.join(out, 'sandbox-ledger'),
  cleanTempDir: 'always',
  timeoutMS: 30000,
  dryRunTimeoutMinutes: 3,
};
