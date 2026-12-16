#!/usr/bin/env node
/* A harness test can never push to a real remote.
 *
 * What happened (run 49681598533 warned "A harness test pushed toward GitHub main"): in the Claude job the step "Arm the push
 * credential" puts git settings into GITHUB_ENV (GIT_CONFIG_COUNT, KEY and VALUE pairs): a credential helper holding the push
 * token, and remote.origin.pushurl set to the real repository on github.com. claudeRunSave.test.js builds a throwaway repo
 * with a local bare "origin" and runs `git push origin main` in it. Its git helper inherited that environment, so git used
 * the real pushurl (it beats the url) and sent the push to GitHub. It was refused only because the throwaway history is not a
 * descendant of the real main. Main shows only pull request merges, so nothing landed.
 *
 * The root fix: every harness test that runs git gives it scripts/lib/cleanGitEnv.js, which strips every such
 * setting. This file proves it three ways:
 *   1. the helper removes the armed push settings and the tokens;
 *   2. claudeRunSave.test.js, run in an environment that is armed the way the Claude job's is (the push address pointed at a
 *      decoy repository that stands for GitHub), sends nothing to the decoy;
 *   3. every harness test that runs git uses the helper, so a new test cannot bring the hole back.
 * Run: node scripts/harness-tests/harnessNoRealPush.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

// 1. the helper
{
  const armed = {
    PATH: process.env.PATH, HOME: process.env.HOME || '/tmp', KEEP_ME: 'yes',
    GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '!/usr/local/lib/claude-push/helper',
    GIT_CONFIG_KEY_1: 'remote.origin.pushurl', GIT_CONFIG_VALUE_1: 'https://github.com/acme/house-book.git',
    GH_TOKEN: 'x', GITHUB_TOKEN: 'x', CLAUDE_PUSH_ARMED: '1', GIT_ASKPASS: '/bin/echo', GIT_DIR: '/elsewhere',
  };
  const e = cleanGitEnv({}, armed);
  t('the helper drops the armed git settings, the tokens and any git redirect', !Object.keys(e).some((k) => /^GIT_CONFIG_(COUNT|KEY_|VALUE_)/.test(k) || ['GH_TOKEN', 'GITHUB_TOKEN', 'CLAUDE_PUSH_ARMED', 'GIT_ASKPASS', 'GIT_DIR'].includes(k)));
  t('the helper keeps what a test needs (PATH, HOME, other variables)', e.PATH === process.env.PATH && e.KEEP_ME === 'yes');
  t('the helper turns off the system and global git config and any prompt', e.GIT_CONFIG_NOSYSTEM === '1' && e.GIT_CONFIG_GLOBAL === '/dev/null' && e.GIT_TERMINAL_PROMPT === '0');
  t('extra variables are set after the clean', cleanGitEnv({ BUMP_ROOT: '/x' }, armed).BUMP_ROOT === '/x');
}

// 2. the save test, in an environment armed like the Claude job's
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'noreal-'));
  const decoy = path.join(root, 'github-decoy.git');
  cp.execFileSync('git', ['init', '-q', '--bare', decoy], { env: cleanGitEnv() });
  const env = Object.assign({}, process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'remote.origin.pushurl', GIT_CONFIG_VALUE_0: decoy });
  // Every remote.origin.pushurl in this environment is the decoy: a git command that does not clean its environment pushes there.
  const r = cp.spawnSync('node', [path.join(__dirname, 'claudeRunSave.test.js')], { encoding: 'utf8', env });
  const refs = cp.execFileSync('git', ['for-each-ref', '--format=%(refname)'], { cwd: decoy, encoding: 'utf8', env: cleanGitEnv() }).trim();
  t('claudeRunSave.test.js still passes in an armed environment', r.status === 0, (r.stdout || '').split('\n').filter((l) => /^FAIL/.test(l)).join(' | ') + (r.stderr || '').slice(0, 300));
  t('and sent nothing toward the real remote (the decoy has no branch at all)', refs === '', refs);
  fs.rmSync(root, { recursive: true, force: true });
}

// 3. every harness test that runs git uses the helper
{
  const files = fs.readdirSync(__dirname).filter((f) => /\.test\.js$/.test(f) && f !== path.basename(__filename));
  const runsGit = (src) => /(?:spawnSync|execFileSync|execFile|spawn)\(\s*['"]git['"]/.test(src) || /\bsh\(\s*\[\s*['"]git['"]/.test(src) || /(?:execSync|exec)\(\s*[`'"]git\s/.test(src) || /,\s*['"]git['"]\s*,\s*\[/.test(src);
  const users = files.filter((f) => runsGit(fs.readFileSync(path.join(__dirname, f), 'utf8')));
  t('the scan finds the harness tests that run git', users.includes('claudeRunSave.test.js') && users.length >= 5, users.join(', '));
  // claudePushAuth.test.js arms git on purpose (it tests the credential helper itself, with a github.com push address), so it
  // cannot use the clean environment. It may never run a push: it only asks the helper for a credential.
  const ARMED_ON_PURPOSE = ['claudePushAuth.test.js'];
  users.forEach((f) => {
    const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
    if (ARMED_ON_PURPOSE.includes(f)) {
      t(`${f}: arms git on purpose and never runs a push`, !/git\(\s*['"](push|fetch|pull|clone|ls-remote)['"]/.test(src) && !/spawnSync\(\s*['"]git['"]\s*,\s*\[\s*['"](push|fetch|pull|clone|ls-remote)['"]/.test(src));
      return;
    }
    t(`${f}: runs git with cleanGitEnv, so it cannot push to a real remote`, /require\('\.\.\/lib\/cleanGitEnv\.js'\)/.test(src) && /cleanGitEnv\(/.test(src.replace(/^.*cleanGitEnv\.js.*$/m, '')));
  });
  const sample = "cp.spawnSync('git', ['push'], { cwd });";
  t('self-test: the scan sees a test that runs git', runsGit(sample));
  t('self-test: a test that runs no git is left alone', !runsGit("cp.spawnSync('node', ['x.js']);"));
}

console.log(fails ? `\nharnessNoRealPush: FAIL (${fails})` : '\nharnessNoRealPush: PASS');
process.exit(fails ? 1 : 0);
