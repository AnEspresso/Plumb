#!/usr/bin/env node
/* Tests for the pre-push check a Claude run does before it pushes (scripts/prePush.js, npm run guard) and for the rules suite a
 * run may start (npm run test:rules), as claude-run.yml wires them.
 *
 * Why (Peter, 12/20/2026): runs pushed, then the guard or engines check failed on something the run could have caught itself
 * (a missing version bump, a 47x48 tap target on #344, #337 with no app file so QA never ran), and a retry run was spent.
 * And a run could not test firestore.rules at all, because the Firebase command line stays denied. The fix is one scoped command, not
 * a looser deny list.
 *
 * Proves:
 *   1. prePush.js runs every script workflow-guard.yml runs (so a new guard step cannot be left out of the pre-push check);
 *   2. fncheck and the rules suite are added only when the branch changed functions/ or a rules file;
 *   3. the app reminders (48px, keep app/** on the branch, the sim shard) appear only for app changes;
 *   4. claude-run.yml tells the run to do it before git push, still denies the raw firebase command, allows npm run, and sets up
 *      Java, the emulator cache and the functions packages that npm run test:rules needs;
 *   5. npm run test:rules runs the same suite as npm run rules.
 * Pure Node, no network, no git. Run: node scripts/harness-tests/prePush.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('../prePush.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const cmdText = (s) => (s.cmd || []).join(' ');
const ran = (steps) => steps.filter((s) => !s.skip).map((s) => (s.harness ? 'harness' : cmdText(s)));

// 1. Every script the guard job runs, the pre-push check runs too.
const guard = read('.github/workflows/workflow-guard.yml');
const guardScripts = [...new Set((guard.match(/node \.?\/?scripts\/[A-Za-z0-9_.-]+\.js\b/g) || []).map((s) => s.replace(/^node /, '')))];
const pre = read('scripts/prePush.js');
t('workflow-guard.yml runs scripts this test can read', guardScripts.length >= 5, JSON.stringify(guardScripts));
guardScripts.forEach((s) => t(`pre-push check runs ${s} (the guard job does)`, pre.includes(s)));
t('pre-push check runs every harness test, as the guard job loops them', /harness: true/.test(pre) && /harness-tests/.test(pre) && /for f in scripts\/harness-tests\/\*\.test\.js/.test(guard));
t('release check and suppression ratchet compare with the base, as the guard job does',
  P.plan([], {}).some((s) => /releaseCheck\.js --base origin\/main/.test(cmdText(s))) && P.plan([], {}).some((s) => /suppressions\.js --base origin\/main/.test(cmdText(s))));

// 2. The targeted steps.
t('a docs-only branch runs the guard steps and no emulator step', !ran(P.plan(['PLATFORM.md'], {})).some((c) => /fncheck|test:rules/.test(c)) && ran(P.plan(['PLATFORM.md'], {})).includes('harness'));
t('a change under functions/ adds npm run fncheck', ran(P.plan(['functions/index.js'], {})).includes('npm run fncheck') && !ran(P.plan(['functions/index.js'], {})).includes('npm run test:rules'));
['firestore.rules', 'storage.rules', 'firestore-next.rules', 'rulescheck.js', 'scripts/rules.mjs'].forEach((f) => t(`a change to ${f} adds npm run test:rules`, ran(P.plan([f], {})).includes('npm run test:rules')));
t('a change to app/ alone adds no emulator step', !ran(P.plan(['app/plumb.html'], {})).some((c) => /fncheck|test:rules/.test(c)));
t('the fix-needs-a-check step runs when a title is given, and says why it is skipped when not',
  ran(P.plan([], { title: 'Fix the thing' })).some((c) => /strengtheningRequired\.js .*--title Fix the thing/.test(c)) && P.plan([], {}).some((s) => s.skip && /--title/.test(s.skip) && /Fix needs a check/.test(s.name)));
t('a pull request title is passed as one argument, never joined into a shell line', P.plan([], { title: 'Fix "a"; rm -rf /' }).find((s) => s.fixCheck).cmd.includes('Fix "a"; rm -rf /'));

// 3. The reminders.
const rem = (f) => P.reminders(f).join('\n');
t('app/ changes remind about 48px tap targets, QA on the run branch and the sim shard', /48px/.test(rem(['app/plumb.html'])) && /QA/.test(rem(['app/plumb.html'])) && /simShard\.js N\/4/.test(rem(['app/plumb.html'])));
t('no app reminders for a change with no app file', P.reminders(['PLATFORM.md', 'scripts/x.js']).length === 0);
t('a rules file change reminds that it needs Peter\'s brief and is never published', /brief from Peter/.test(rem(['firestore.rules'])) && /Never publish/.test(rem(['firestore.rules'])));

// 4. claude-run.yml
const run = read('.github/workflows/claude-run.yml');
const prompt = run.slice(run.indexOf('prompt: |'), run.indexOf('claude_args:'));
const pushAt = prompt.indexOf('git push origin');
const preAt = prompt.indexOf('npm run guard');
t('the run prompt tells Claude to run npm run guard before git push', preAt > 0 && pushAt > 0 && /before (you )?(it )?push|before the push|before git push/i.test(prompt.slice(Math.max(0, preAt - 400), preAt + 600)), String(preAt));
t('the run prompt names fncheck, the 48px tap target rule and keeping app/** on the run branch for QA', /fncheck/.test(prompt) && /48px/.test(prompt) && /app\/\*\*/.test(prompt) && /QA/.test(prompt));
t('the run prompt names npm run test:rules and says the firebase command stays off', /npm run test:rules/.test(prompt) && /firebase/i.test(prompt));
const denied = (run.match(/--disallowedTools "([^"]*)"/) || [])[1] || '';
const allowed = (run.match(/--allowedTools "([^"]*)"/) || [])[1] || '';
t('the raw firebase and gcloud commands stay denied', denied.split(',').includes('Bash(firebase:*)') && denied.split(',').includes('Bash(gcloud:*)'));
t('npm run stays allowed, and no firebase or deploy command was added to the allowed list', allowed.split(',').includes('Bash(npm run:*)') && !/firebase|gcloud|deploy|publish/i.test(allowed));
t('Java is set up for the emulator (Temurin 21, as rules.yml does)', /actions\/setup-java@/.test(run) && /distribution:\s*temurin/.test(run) && /java-version:\s*21/.test(run));
const rulesYml = read('.github/workflows/rules.yml');
const emuKey = (rulesYml.match(/key:\s*(firebase-emulators-[\w.-]+)/) || [])[1];
t('the emulator download is cached under the same key rules.yml uses', !!emuKey && run.includes('~/.cache/firebase/emulators') && run.includes(emuKey), String(emuKey));
t('the functions packages are installed for the rules suite (npm ci in functions/)', /cd functions && npm ci/.test(run));
const at = (needle) => run.indexOf(needle);
t('Java and the install step come before Claude starts', at('actions/setup-java@') > 0 && at('actions/setup-java@') < at('Install the packages') && at('Install the packages') < at('anthropics/claude-code-action'));

// 5. package.json
const pkg = JSON.parse(read('package.json'));
t('npm run test:rules runs the same suite as npm run rules', pkg.scripts['test:rules'] === pkg.scripts.rules && /scripts\/rules\.mjs/.test(pkg.scripts['test:rules']), String(pkg.scripts['test:rules']));
t('npm run guard (and its old name npm run prepush) runs scripts/prePush.js', pkg.scripts.guard === 'node scripts/prePush.js' && pkg.scripts.prepush === 'node scripts/prePush.js', String(pkg.scripts.guard));
t('no script in package.json deploys or publishes rules', !Object.entries(pkg.scripts).some(([k, v]) => /deploy|publish/.test(k) || /firebase deploy|--only (firestore|storage):rules/.test(v)));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
