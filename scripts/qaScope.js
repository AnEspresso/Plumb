#!/usr/bin/env node
/* Does this push need SitePlumb QA? The first job of .github/workflows/qa.yml asks, in place of a `paths` list.
 *
 * Why (docs/audits/2026-12-25-failure-evals.md, E3): the `paths` list looked at the newest push only, so a branch whose
 * last commit changed just a test or a document merged with no QA run on the merged code (#287, #312, #335, #524, #536).
 * It also named almost nothing outside app/, though QA opens the website, the rules and the server files: #491 replaced
 * the home page, QA never ran, and the website walk stayed broken on main for the next three app pull requests.
 *
 * The rule: QA runs when any file in the whole branch (git diff --name-only origin/main...HEAD) is one QA covers.
 *   on main            origin/main is this commit, so it compares with the commit main was at before the push
 *   started by hand    always runs
 *   cannot tell        runs (a comparison that fails never skips QA)
 *
 * COVERED is the list. scripts/harness-tests/qaScope.test.js reads the QA scripts and fails when one of them opens a file
 * that is not on it, so a new check that reads a new file cannot quietly go untested.
 *
 * Writes run=true or run=false to $GITHUB_OUTPUT. Plain Node, no packages. Run here: node scripts/qaScope.js
 */
'use strict';
const fs = require('fs');
const { spawnSync } = require('child_process');

/* An entry ending in / covers everything under that folder. Anything else is one exact file. */
const COVERED = [
  // the app, its test packages, and the QA workflow and this list themselves
  'app/', 'package.json', 'package-lock.json', '.github/workflows/qa.yml', 'scripts/qaScope.js',
  // the website (scripts/build-site.sh copies these; the site walk and the sideways-scroll check open them)
  'index.html', 'homeowners.html', 'switch.html', 'pitch-a.html', '404.html', 'site.css', 'phone.css', 'tokens.css', 'dates.js', 'sw.js',
  'CNAME', '.nojekyll', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'img/',
  // rules and server files the sim reads
  'firestore.rules', 'firestore-next.rules', 'functions/index.js', 'functions/lib/',
  // scripts QA runs or loads
  'scripts/build-site.sh', 'scripts/stripApp.js', 'scripts/simParallel.js', 'scripts/simShard.js', 'scripts/simShardGate.js', 'scripts/engineGate.js', 'scripts/siteScroll.js', 'scripts/sheet-contract.mjs',
  'scripts/netfake.cjs', 'scripts/f2-money-fixture.cjs', 'scripts/strip-member-emails.mjs', 'scripts/lib/appclock.cjs', 'scripts/lib/fakeWorker.js', 'scripts/lib/moneyGuard.mjs',
  // other files the sim reads
  '.github/workflows/strip-member-emails.yml', '.gitignore',
];

const covers = (file, list = COVERED) => list.some((e) => (e.endsWith('/') ? file.startsWith(e) : file === e));

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  return r.status === 0 ? r.stdout : null;
}

/* env: GITHUB_EVENT_NAME, GITHUB_REF, QA_BEFORE (the push's previous commit). -> { run, why } */
function decide(env, cwd) {
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') return { run: true, why: 'started by hand' };
  const ref = env.GITHUB_REF || '';
  if (ref && !ref.startsWith('refs/heads/')) return { run: true, why: `${ref} is not a branch` };
  let base = 'origin/main';
  if (ref === 'refs/heads/main') {
    base = env.QA_BEFORE || '';
    if (!/^[0-9a-f]{40}$/.test(base) || /^0+$/.test(base)) return { run: true, why: 'a push to main with no earlier commit to compare with' };
  }
  const out = git(['diff', '--name-only', '--no-renames', '-z', `${base}...HEAD`], cwd);
  if (out === null) return { run: true, why: `could not compare with ${base}, so QA runs` };
  const files = out.split('\0').filter(Boolean);
  const hit = files.filter((f) => covers(f));
  if (hit.length) return { run: true, why: `${hit.length} of ${files.length} changed files are ones QA covers: ${hit.slice(0, 5).join(', ')}` };
  return { run: false, why: `none of the ${files.length} changed files is one QA covers` };
}

if (require.main === module) {
  const d = decide(process.env);
  console.log(`qaScope: ${d.run ? 'run' : 'skip'} QA, ${d.why}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.run}\n`);
}

module.exports = { COVERED, covers, decide };
