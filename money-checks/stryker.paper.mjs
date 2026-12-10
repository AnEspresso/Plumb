/* Mutation test of the server's money history (functions/lib/paperTrail.js): Stryker plants one bug at a time
   (a flipped comparison, a dropped line, a changed constant) and runs the paper-trail tests. A planted bug the tests
   do not catch "survives" and is listed by money-checks/mutation-report.cjs. Report only: a low score does not fail CI.
   Run: npx stryker run money-checks/stryker.paper.mjs   (reports: $MONEY_REPORTS, default <tmp>/money-mutation) */
import os from 'os';
import path from 'path';
const out = process.env.MONEY_REPORTS || path.join(os.tmpdir(), 'money-mutation');
export default {
  testRunner: 'command',
  commandRunner: { command: 'node functions/paperTrail.test.js && node functions/moneyTrail.test.js' },
  mutate: ['functions/lib/paperTrail.js'],
  /* the sandbox holds only what the tests read */
  ignorePatterns: ['**', '!functions/lib/**', '!functions/paperTrail.test.js', '!functions/moneyTrail.test.js', '!functions/index.js', '!package.json'],
  coverageAnalysis: 'off',
  reporters: ['clear-text', 'json', 'progress'],
  jsonReporter: { fileName: path.join(out, 'paper.json') },
  clearTextReporter: { allowColor: false, logTests: false, maxTestsToLog: 0 },
  thresholds: { high: 90, low: 75, break: null },
  concurrency: Number(process.env.MONEY_MUTATION_CONCURRENCY || Math.max(1, os.cpus().length - 1)),
  tempDirName: path.join(out, 'sandbox-paper'),
  cleanTempDir: 'always',
  timeoutMS: 10000,
};
