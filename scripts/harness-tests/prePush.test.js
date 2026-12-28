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
 *   3. the app reminders (48px, keep app/** on the branch, the sim part) appear only for app changes;
 *   4. claude-run.yml tells the run to do it before git push, still denies the raw firebase command, allows npm run, and sets up
 *      Java, the emulator cache and the functions packages that npm run test:rules needs;
 *   5. npm run test:rules runs the same suite as npm run rules;
 *   6. the harness and the functions tests run the way CI runs them (audit E1): a test that loads an installed package fails
 *      under scripts/lib/noPackages.cjs with the audit's message, a test that pushes to the real repository address is caught
 *      in the empty repository the push address points at, and a test that cleans its git environment never reaches it;
 *   7. the saved-picture step (E2 of docs/audits/2026-12-25-failure-evals.md): it is planned only when an app page, style or qa.js
 *      changed, runs only on a GitHub runner (anywhere else it prints skip and why), fails on a runner when Chrome is missing or a
 *      picture is past the limit, and remembers a pass by commit so the Stop hook does not pay twice;
 *   8. the secret-scan step (E8): the same gitleaks command secret-scan.yml runs, over origin/main..HEAD; a missing scanner fails on a
 *      runner and skips elsewhere; a key-shaped text in a commit fails, with the message that says to join the commits;
 *   9. claude-run.yml keeps puppeteer's Chrome under qa.yml's cache key, installs the gitleaks version secret-scan.yml uses against a
 *      fixed checksum, and lets the run join its unpushed commits (git reset --soft origin/main, and nothing wider).
 * Pure Node, no network, no git. Run: node scripts/harness-tests/prePush.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { spawnSync } = cp;
const P = require('../prePush.js');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');
const CHROME = path.join(__dirname, '..', 'lib', 'chromePath.js');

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
const PARTS = require('../simShard.js').DEFAULT_PARTS;   // how many parts npm run sim runs, so the reminder cannot go stale again
t('app/ changes remind about 48px tap targets, QA on the run branch and the sim part', /48px/.test(rem(['app/plumb.html'])) && /QA/.test(rem(['app/plumb.html'])) && rem(['app/plumb.html']).includes(`simShard.js N/${PARTS}.`) && rem(['app/plumb.html']).includes(`the sim in ${PARTS} parts`));
t('nothing in the pre-push check describes the old sim (4 shards, 9 minutes)', !/4 shards|9 minutes|N\/4/.test(pre), (pre.match(/.*(4 shards|9 minutes|N\/4).*/) || [])[0]);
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

// 6. Test the way CI tests: no installed packages, and no push to the real address.
t('the harness step runs with no installed packages', P.plan([], {}).some((s) => s.harness && s.noPackages));
t('a change under functions/ adds node functions/runtests.js with no installed packages',
  P.plan(['functions/index.js'], {}).some((s) => cmdText(s) === 'node functions/runtests.js' && s.noPackages) && !ran(P.plan(['PLATFORM.md'], {})).includes('node functions/runtests.js'));
t('a change under functions/ still runs the emulator check as well', ran(P.plan(['functions/index.js'], {})).includes('npm run fncheck'));
{
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'prepush-test-'));
  const { env, decoy } = P.noPackagesEnv({ PATH: process.env.PATH, HOME: process.env.HOME || work, NODE_OPTIONS: '--no-warnings' });
  t('the hook is loaded with NODE_OPTIONS, beside what was already set', /--no-warnings/.test(env.NODE_OPTIONS) && /--require .*noPackages\.cjs/.test(env.NODE_OPTIONS), env.NODE_OPTIONS);
  // Any package that is installed here (CI has none). Its name is read from the folder, so this file itself needs no package.
  const nm = path.join(ROOT, 'node_modules');
  const pkg = fs.existsSync(nm) ? fs.readdirSync(nm).find((n) => /^[a-z]/.test(n) && fs.existsSync(path.join(nm, n, 'package.json'))) : null;
  if (pkg) {
    const load = ['-e', 'require(process.argv[1])', pkg];
    const loads = cp.spawnSync('node', load, { cwd: ROOT, env, encoding: 'utf8' });
    t('a test that loads an installed package fails with the audit message',
      loads.status !== 0 && loads.stderr.includes(`Cannot find module '${pkg}' (this test runs in a CI job with no installed packages)`), loads.stderr.slice(0, 300));
    const free = Object.assign({}, process.env); delete free.NODE_OPTIONS;
    const plain = cp.spawnSync('node', load, { cwd: ROOT, env: free, encoding: 'utf8' });
    t('the same load works without the hook (so the hook is what refused it)', plain.status === 0, plain.stderr.slice(0, 200));
    const child = cp.spawnSync('node', ['-e', "require('child_process').execFileSync('node',['-e','require(process.argv[1])',process.argv[1]],{stdio:'inherit'})", pkg], { cwd: ROOT, env, encoding: 'utf8' });
    t('a program the test starts is held to it as well', child.status !== 0 && /no installed packages/.test(child.stderr), child.stderr.slice(0, 200));
  } else console.log('skip  no installed package here, so the package-refusal check has nothing to refuse (CI has none, as intended)');
  const fine = cp.spawnSync('node', ['-e', "require('fs');require('node:path');require('./scripts/bump.js')"], { cwd: ROOT, env, encoding: 'utf8' });
  t('built-in modules and the repo\'s own scripts still load under the hook', fine.status === 0, fine.stderr.slice(0, 300));

  // A repository with a real-looking origin, and a test that pushes without cleaning its git environment.
  const repo = path.join(work, 'repo');
  const git = (args, e) => cp.spawnSync('git', args, { cwd: repo, env: e || cleanGitEnv(), encoding: 'utf8' });
  fs.mkdirSync(repo);
  git(['init', '-q', '-b', 'claude/some-branch']);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'x');
  git(['add', '.']);
  git(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'one']);
  const realLooking = path.join(work, 'github-real.git');
  git(['init', '-q', '--bare', realLooking]);
  git(['remote', 'add', 'origin', realLooking]);
  t('nothing is in the empty repository before any test runs', P.pushedTo(decoy).length === 0);
  const cleanPush = git(['push', 'origin', 'claude/some-branch'], cleanGitEnv());
  t('a test that cleans its git environment reaches only its own origin, never the push address', cleanPush.status === 0 && P.pushedTo(decoy).length === 0, cleanPush.stderr);
  const leakyPush = git(['push', 'origin', 'claude/some-branch:refs/heads/claude/leaked'], Object.assign({}, env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }));
  t('a test that pushes without cleaning lands in the empty repository, and the check sees the branch', leakyPush.status === 0 && P.pushedTo(decoy).includes('claude/leaked'), leakyPush.stderr + JSON.stringify(P.pushedTo(decoy)));
  const armed = P.noPackagesEnv({ PATH: process.env.PATH, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: 'x' }).env;
  t('a push address is added after the git settings already armed, not over them', armed.GIT_CONFIG_COUNT === '2' && armed.GIT_CONFIG_KEY_0 === 'credential.helper' && armed.GIT_CONFIG_KEY_1 === 'remote.origin.pushurl', JSON.stringify(armed));
  fs.rmSync(work, { recursive: true, force: true });
}

// 7. The saved pictures (E2).
const PIC = 'Saved pictures and real-Chrome checks (node app/qa.js)';
const picStep = (files, runner) => P.plan(files, { runner }).find((s) => s.name === PIC);
['plumb.html', 'plumb.css', 'plumb.js', 'p.html', 'p.css', 'p-es.js', 'tokens.css', 'qa.js'].forEach((f) => {
  t(`a change to app/${f} plans node qa.js on a runner`, picStep(['app/' + f], true).pictures === true && cmdText(picStep(['app/' + f], true)) === 'node qa.js');
  t(`a change to app/${f} prints skip and why off a runner`, !!picStep(['app/' + f], false).skip && /not a GitHub runner/.test(picStep(['app/' + f], false).skip) && /0\.85%/.test(picStep(['app/' + f], false).skip));
});
t('a change to another app file (sw.js, sim.js) or a doc plans no picture step, even on a runner', ['app/sw.js', 'app/sim.js', 'PLATFORM.md', 'scripts/prePush.js'].every((f) => !!picStep([f], true).skip && /no app page/.test(picStep([f], true).skip)));
t('plan() with no runner flag never plans the pictures (a test or a person elsewhere gets skip)', !!picStep(['app/plumb.html'], undefined).skip);
t('onRunner is true only for GITHUB_ACTIONS=true', P.onRunner({ GITHUB_ACTIONS: 'true' }) === true && P.onRunner({}) === false && P.onRunner({ GITHUB_ACTIONS: 'false' }) === false);

const quiet = (fn) => { const log = console.log; const lines = []; console.log = (...a) => lines.push(a.join(' ')); try { return { r: fn(), said: lines.join('\n') }; } finally { console.log = log; } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prepush-test-'));
const picDeps = (o) => Object.assign({ head: () => 'abc123def4567890', clean: () => true, snapshot: () => ({ untracked: [], modified: [] }), putBack: () => {}, tmp, chrome: () => true, capture: () => ({ code: 0, out: 'PASS' }) }, o || {});
const PICSTEP = { pictures: true, cmd: ['node', 'qa.js'] };
{
  let ran = 0;
  const miss = quiet(() => P.runPictures(PICSTEP, picDeps({ chrome: () => false, capture: () => { ran++; return { code: 0, out: '' }; } })));
  t('a runner without puppeteer\'s Chrome FAILS the pictures step, and does not run qa.js', miss.r.code === 1 && !miss.r.skipped && ran === 0 && /Chrome is missing/.test(miss.said) && /failure, not a skip/.test(miss.said), JSON.stringify(miss));
  const bad = quiet(() => P.runPictures(PICSTEP, picDeps({ capture: () => ({ code: 1, out: 'FAIL (1):\n  x pixel baseline: 08-job-cost-report  [3.24% pixels changed - see qa-shots/08-job-cost-report.DIFF.png or re-bless]\n' }) })));
  t('a picture past the limit FAILS the step', bad.r.code === 1 && !bad.r.skipped, JSON.stringify(bad.r));
  t('the failure names the picture, its percent, the limit and the DIFF file, and says what to do', bad.said.includes('Picture 08-job-cost-report changed 3.24% (limit 0.6%). Look at app/qa-shots/08-job-cost-report.DIFF.png. If you meant it, update that one picture and say so in the pull request. If not, fix the page.'), bad.said);
  const size = quiet(() => P.runPictures(PICSTEP, picDeps({ head: () => 'size1', capture: () => ({ code: 1, out: '  x pixel baseline: 11-guest-packet  [size changed]\n' }) })));
  t('a picture whose size changed also fails, with the picture named', size.r.code === 1 && /Picture 11-guest-packet could not be compared \(size changed\)/.test(size.said), size.said);
  const other = quiet(() => P.runPictures(PICSTEP, picDeps({ head: () => 'other1', capture: () => ({ code: 1, out: '  x some other check\n' }) })));
  t('another failed qa.js check fails the step too', other.r.code === 1 && /node app\/qa\.js failed/.test(other.said));
  t('a failed run remembers nothing', !fs.existsSync(P.pictureMemory('abc123def4567890', tmp)) && !fs.existsSync(P.pictureMemory('size1', tmp)));
  let calls = 0;
  const ok = () => P.runPictures(PICSTEP, picDeps({ capture: () => { calls++; return { code: 0, out: 'PASS' }; } }));
  const first = ok(), second = ok();
  t('a pass is remembered by commit: the second call is a skip that does not run qa.js again', first.code === 0 && !first.skipped && second.code === 0 && second.skipped === true && /already passed/.test(second.note) && calls === 1, JSON.stringify([first, second, calls]));
  t('the memory is per commit: another commit runs qa.js again', (() => { const r = P.runPictures(PICSTEP, picDeps({ head: () => 'fffffffffff0', capture: () => { calls++; return { code: 0, out: 'PASS' }; } })); return r.code === 0 && !r.skipped && calls === 2; })());
  const dirty = P.runPictures(PICSTEP, picDeps({ clean: () => false, capture: () => { calls++; return { code: 0, out: 'PASS' }; } }));
  t('uncommitted changes to the page files ignore the memory and write none', dirty.code === 0 && !dirty.skipped && calls === 3 && !fs.existsSync(P.pictureMemory('dirtyhead', tmp)));
  const d2 = P.runPictures(PICSTEP, picDeps({ head: () => 'dirtyhead', clean: () => false }));
  t('a pass on a dirty tree is not remembered', d2.code === 0 && !fs.existsSync(P.pictureMemory('dirtyhead', tmp)));
  const seen = [];
  P.runPictures(PICSTEP, picDeps({ head: () => 'restore1', snapshot: () => ({ untracked: ['app/qa-baseline/x.png'], modified: [] }), putBack: (before) => seen.push(before) }));
  t('what the folders looked like before the run is taken first and handed back to the cleanup after it, so the run\'s own files are put back and nobody else\'s', seen.length === 1 && seen[0].untracked[0] === 'app/qa-baseline/x.png');
  // The real cleanup, on this repository's two picture folders, with a qa.js that is faked: it redraws a committed picture, blesses a new baseline and leaves a DIFF.
  const shots = path.join(ROOT, 'app', 'qa-shots'), base = path.join(ROOT, 'app', 'qa-baseline');
  const tracked = path.join(shots, '02-exit-fork.png'), original = fs.readFileSync(tracked);
  const mine = path.join(base, 'zz-prepush-test-mine.png'), blessed = path.join(base, 'zz-prepush-test-blessed.png'), diff = path.join(shots, 'zz-prepush-test.DIFF.png');
  const dirtyNow = () => (spawnSync('git', ['status', '--porcelain', '--', 'app/qa-shots/02-exit-fork.png'], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() }).stdout || '').trim() !== '';
  try {
    fs.writeFileSync(mine, 'mine');
    quiet(() => P.runPictures(PICSTEP, { head: () => 'realcleanup1', clean: () => true, tmp, chrome: () => true, capture: () => { fs.appendFileSync(tracked, 'x'); fs.writeFileSync(blessed, 'b'); fs.writeFileSync(diff, 'd'); return { code: 1, out: '' }; } }));
    t('after a run the redrawn committed picture is restored and the newly blessed baseline is removed', !dirtyNow() && !fs.existsSync(blessed));
    t('a DIFF picture stays to be looked at, and a file that was there before the run is not touched', fs.existsSync(diff) && fs.existsSync(mine));
  } finally {
    fs.rmSync(mine, { force: true }); fs.rmSync(blessed, { force: true }); fs.rmSync(diff, { force: true }); fs.writeFileSync(tracked, original);
  }
}
const chromeSrc = fs.readFileSync(CHROME, 'utf8');
t('the Chrome probe waits for puppeteer\'s executablePath() (puppeteer 26 returns a promise) and lives in its own file, so prePush.js needs no package',
  /Promise\.resolve\(\)\s*\.then\(\(\) => require\('puppeteer'\)\.executablePath\(\)\)/.test(chromeSrc) && !/puppeteer'\)/.test(pre) && /lib', 'chromePath\.js/.test(pre));
t('the Chrome probe exits 0 when Chrome is there and 3 when it is not (this computer: ' + (spawnSync('node', [CHROME]).status === 0 ? 'there' : 'missing') + ')', [0, 3].includes(spawnSync('node', [CHROME]).status));

// 8. The secret scan (E8).
const scan = read('.github/workflows/secret-scan.yml');
const SCAN = P.plan([], { base: 'origin/main' }).find((s) => s.gitleaks);
t('the secret scan step is always planned, over origin/main..HEAD', !!SCAN && !SCAN.skip && /origin\/main\.\.HEAD/.test(SCAN.name) && SCAN.base === 'origin/main');
t('the secret scan uses the base it was given', P.plan([], { base: 'main' }).find((s) => s.gitleaks).base === 'main');
const ciCmd = (scan.match(/\.\/gitleaks (git \. .*)$/m) || [])[1] || '';
t('the arguments are the ones secret-scan.yml runs (git ., .gitleaks.toml, --log-opts, --redact, --no-banner, -v)',
  !!ciCmd && P.gitleaksArgs('R').join(' ') === ciCmd.replace('--log-opts="$RANGE"', '--log-opts=R..HEAD'), P.gitleaksArgs('R').join(' ') + ' | ' + ciCmd);
{
  let seen = null;
  const finding = 'Finding:     token=REDACTED\nSecret:      REDACTED\nRuleID:      github-pat\nFile:        scripts/x.js\nLine:        12\nCommit:      0123456789abcdef0123456789abcdef01234567\n';
  const bad = quiet(() => P.runGitleaks(SCAN, { find: () => '/bin/gitleaks', capture: (c) => { seen = c; return { code: 1, out: finding }; } }));
  t('a commit with key-shaped text FAILS the step', bad.r.code === 1 && !bad.r.skipped);
  t('the command is gitleaks with the CI arguments and the range origin/main..HEAD', seen && seen[0] === '/bin/gitleaks' && seen.slice(1).join(' ') === 'git . --config .gitleaks.toml --log-opts=origin/main..HEAD --redact --no-banner -v', JSON.stringify(seen));
  t('the message names the commit, file and line, says removing it later does not clear it, and says to join the commits', /key-shaped text in commit 0123456789ab, scripts\/x\.js:12\./.test(bad.said) && /Removing it in a new commit does not clear it/.test(bad.said) && /Build the fake key at run time, then join your unpushed commits into one before you push/.test(bad.said) && /git reset --soft origin\/main/.test(bad.said), bad.said);
  const clean = quiet(() => P.runGitleaks(SCAN, { find: () => '/bin/gitleaks', capture: () => ({ code: 0, out: 'no leaks found' }) }));
  t('a clean branch passes', clean.r.code === 0 && !clean.r.skipped);
  const missR = quiet(() => P.runGitleaks(Object.assign({}, SCAN, { runner: true }), { find: () => null }));
  t('a missing scanner on a runner FAILS (a failure, not a skip)', missR.r.code === 1 && !missR.r.skipped && /not installed on this runner/.test(missR.said) && /failure, not a skip/.test(missR.said), JSON.stringify(missR));
  const missL = quiet(() => P.runGitleaks(Object.assign({}, SCAN, { runner: false }), { find: () => null }));
  t('a missing scanner on another computer is a skip that says why', missL.r.code === 0 && missL.r.skipped === true && /not installed on this computer/.test(missL.r.note));
  const noFinding = quiet(() => P.runGitleaks(SCAN, { find: () => '/bin/gitleaks', capture: () => ({ code: 1, out: 'boom' }) }));
  t('a scan that fails without a readable finding still fails and still gives the advice', noFinding.r.code === 1 && /join your unpushed commits into one/.test(noFinding.said));
}
// With a real gitleaks (a runner has one; another computer may not), the whole thing on a real repository.
const realBin = (() => { const e = process.env; const c = [e.GITLEAKS_BIN, 'gitleaks', path.join(ROOT, 'gitleaks')].filter(Boolean); return c.find((x) => spawnSync(x, ['version'], { encoding: 'utf8' }).status === 0) || null; })();
if (!realBin) console.log('skip  real gitleaks on a real repository (gitleaks is not installed on this computer; a GitHub runner has it)');
else {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'prepush-gl-'));
  const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'].concat(a), { cwd: repo, encoding: 'utf8', env: cleanGitEnv() });
  g('init', '-q', '-b', 'main');
  fs.copyFileSync(path.join(ROOT, '.gitleaks.toml'), path.join(repo, '.gitleaks.toml'));
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
  g('add', '-A'); g('commit', '-q', '-m', 'main');
  g('switch', '-q', '-c', 'work');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'fine\n');
  g('add', '-A'); g('commit', '-q', '-m', 'clean work');
  const step = { gitleaks: true, runner: true, base: 'main' };
  const realCap = (cmd, o) => { const r = spawnSync(cmd[0], cmd.slice(1), Object.assign({ encoding: 'utf8' }, o)); return { code: r.status === null ? 1 : r.status, out: (r.stdout || '') + (r.stderr || '') }; };
  const withCwd = { find: () => realBin, capture: (cmd) => realCap(cmd, { cwd: repo }) };
  const okRun = quiet(() => P.runGitleaks(step, withCwd));
  t('real gitleaks: a clean branch passes', okRun.r.code === 0, okRun.said);
  fs.writeFileSync(path.join(repo, 'c.js'), 'const token = "' + ['ghp_', 'R7kP2mQ9xV4nB8cZ1dF5gH3jL6sT0wY2aE9u'].join('') + '";\n');
  g('add', '-A'); g('commit', '-q', '-m', 'adds a key');
  const badRun = quiet(() => P.runGitleaks(step, withCwd));
  t('real gitleaks: a commit with key-shaped text fails, naming the file', badRun.r.code === 1 && /c\.js/.test(badRun.said), badRun.said);
  fs.writeFileSync(path.join(repo, 'c.js'), 'const token = process.env.T;\n');
  g('add', '-A'); g('commit', '-q', '-m', 'removes the key');
  const stillBad = quiet(() => P.runGitleaks(step, withCwd));
  t('real gitleaks: removing the key in a later commit does not clear it', stillBad.r.code === 1);
  g('reset', '--soft', 'main'); g('commit', '-q', '-m', 'one commit');
  const joined = quiet(() => P.runGitleaks(step, withCwd));
  t('real gitleaks: after the commits are joined into one, the scan passes', joined.r.code === 0, joined.said);
}

// 9. claude-run.yml and qa.yml.
const qa = read('.github/workflows/qa.yml');
const qaKey = (qa.match(/key:\s*(puppeteer-\$\{\{[^}]*\}\}-\$\{\{[^}]*\}\})/) || [])[1];
t('claude-run.yml caches puppeteer\'s Chrome under ~/.cache/puppeteer with the key qa.yml uses', !!qaKey && run.includes(qaKey) && run.includes('~/.cache/puppeteer'), String(qaKey));
t('claude-run.yml no longer skips the Chrome download', !/PUPPETEER_SKIP_DOWNLOAD/.test(run));
t('the Chrome cache comes before the install step', at('Cache puppeteer') > 0 && at('Cache puppeteer') < at('Install the packages'));
const glVer = (scan.match(/gitleaks\/releases\/download\/v([\d.]+)\//) || [])[1];
const runVer = (run.match(/GITLEAKS_VERSION:\s*'?([\d.]+)'?/) || [])[1];
t('claude-run.yml installs the gitleaks version secret-scan.yml uses', !!glVer && glVer === runVer, glVer + ' vs ' + runVer);
const sha = (run.match(/GITLEAKS_SHA256:\s*([0-9a-f]{64})\b/) || [])[1];
t('the gitleaks download is checked against a fixed 64-digit checksum before it is unpacked', !!sha && /sha256sum -c -/.test(run) && run.indexOf('sha256sum -c -') < run.indexOf('tar xzf'));
t('gitleaks is installed before Claude starts', at('Install gitleaks') > at('Install the packages') && at('Install gitleaks') < at('anthropics/claude-code-action'));
t('claude-run.yml lets the run join its commits with git reset --soft origin/main, and nothing wider', allowed.split(',').includes('Bash(git reset --soft origin/main)') && !allowed.split(',').some((r) => /^Bash\(git reset/.test(r) && r !== 'Bash(git reset --soft origin/main)'));
t('the run prompt says what to do when gitleaks finds a key (build it at run time, join the commits)', /gitleaks/.test(prompt) && /at run time/.test(prompt) && /git reset --soft origin\/main/.test(prompt));
t('qa.yml no longer says the runner has no qa-baseline directory', !/has no qa-baseline\/ directory/.test(qa) && /Pixel baselines: app\/qa-baseline\/ commits some of the pictures/.test(qa));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
