#!/usr/bin/env node
/* Runs the real "Save unfinished work" step of .github/workflows/claude-run.yml in a throwaway git repo
 * with a local bare "origin", so the timeout path is proven here and not first met on GitHub.
 * Run: node scripts/harness-tests/claudeRunSave.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };

const yml = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'claude-run.yml'), 'utf8').split('\n');
const at = yml.findIndex((l) => /^\s+id:\s*save\s*$/.test(l));
const runAt = yml.findIndex((l, i) => i > at && /^\s+run:\s*\|\s*$/.test(l));
const indent = yml[runAt + 1].match(/^ */)[0].length;
const script = [];
for (let i = runAt + 1; i < yml.length && (yml[i].trim() === '' || yml[i].match(/^ */)[0].length >= indent); i++) script.push(yml[i].slice(indent));
const SCRIPT = script.join('\n');
t('found the save step script in claude-run.yml', at > 0 && SCRIPT.includes('git push'));

// Every git command here runs with a clean environment (see scripts/lib/cleanGitEnv.js): in the Claude job the environment points
// pushes at the real repository on github.com, and a test must only ever reach the throwaway origin it built (run 49681598533).
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: cleanGitEnv() }).trim();

function scenario({ outcome, elapsed, dirty, hook }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'save-'));
  const origin = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  git(root, 'init', '-q', '--bare', origin);
  git(root, 'clone', '-q', origin, work);
  // Before anything is pushed: every push from this clone must go to the throwaway origin, whatever the environment says.
  if (git(work, 'remote', 'get-url', '--push', 'origin') !== origin) throw new Error('refusing to run: origin would push to ' + git(work, 'remote', 'get-url', '--push', 'origin') + ' and not to the throwaway repository');
  git(work, 'config', 'user.email', 't@example.com'); git(work, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(work, 'a.txt'), 'one\n');
  git(work, 'add', '.'); git(work, 'commit', '-q', '-m', 'init'); git(work, 'branch', '-M', 'main'); git(work, 'push', '-q', 'origin', 'main');
  git(work, 'switch', '-q', '-c', 'claude/fix-thing-9');
  if (dirty) fs.writeFileSync(path.join(work, 'work-in-progress.txt'), 'half done\n');
  if (hook) { fs.writeFileSync(path.join(work, '.git', 'hooks', 'pre-push'), '#!/bin/sh\ntouch "$PWD/HOOK-RAN"\nexit 0\n', { mode: 0o755 }); fs.writeFileSync(path.join(work, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\ntouch "$PWD/HOOK-RAN"\nexit 0\n', { mode: 0o755 }); }
  const out = path.join(root, 'gh-output.txt');
  fs.writeFileSync(out, '');
  const now = Math.floor(Date.now() / 1000);
  const r = spawnSync('bash', ['-c', SCRIPT], {
    cwd: work, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GH_TOKEN: 'fake-token-value', BRANCH: 'claude/fix-thing-9', CLAUDE_OUTCOME: outcome, STARTED: String(now - elapsed), STEP_LIMIT_MIN: '75', GITHUB_OUTPUT: out },
  });
  const outputs = Object.fromEntries(fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  const refs = git(origin, 'for-each-ref', '--format=%(refname)').split('\n').filter(Boolean).sort();
  const res = { r, outputs, refs, work, origin, root, hookRan: fs.existsSync(path.join(work, 'HOOK-RAN')), log: (r.stdout || '') + (r.stderr || '') };
  return res;
}
const done = (s) => fs.rmSync(s.root, { recursive: true, force: true });

{
  const s = scenario({ outcome: 'success', elapsed: 600, dirty: false });
  t('a good run saves nothing and says not timed out', s.r.status === 0 && s.outputs.timed_out === 'false' && !s.outputs.wip_branch && s.refs.join() === 'refs/heads/main');
  done(s);
}
{
  const s = scenario({ outcome: 'failure', elapsed: 600, dirty: true });
  t('a failed run (not a timeout) pushes the half-done work to claude/wip-<name> only', s.outputs.timed_out === 'false' && s.outputs.wip_branch === 'claude/wip-fix-thing-9'
    && s.refs.join() === 'refs/heads/claude/wip-fix-thing-9,refs/heads/main');
  t('the saved branch holds the unfinished file and main is untouched', git(s.origin, 'show', 'claude/wip-fix-thing-9:work-in-progress.txt') === 'half done' && git(s.origin, 'log', '--oneline', 'main').split('\n').length === 1);
  done(s);
}
{
  const s = scenario({ outcome: 'failure', elapsed: 75 * 60, dirty: true });
  t('a run that hit the step limit says timed_out and saves the work', s.outputs.timed_out === 'true' && s.outputs.wip_branch === 'claude/wip-fix-thing-9');
  done(s);
}
{
  const s = scenario({ outcome: 'cancelled', elapsed: 80 * 60, dirty: true });
  t('a cancelled run says timed_out and saves the work', s.outputs.timed_out === 'true' && s.outputs.wip_branch === 'claude/wip-fix-thing-9');
  done(s);
}
{
  const s = scenario({ outcome: 'failure', elapsed: 600, dirty: false });
  t('nothing to save (clean, nothing unpushed) means no branch is pushed', !s.outputs.wip_branch && s.refs.join() === 'refs/heads/main' && /Nothing to save/.test(s.log));
  done(s);
}
{
  const s = scenario({ outcome: 'failure', elapsed: 600, dirty: true, hook: true });
  t('git hooks Claude may have written do not run while saving', !s.hookRan && s.outputs.wip_branch === 'claude/wip-fix-thing-9');
  t('the token never appears in the step output', !s.log.includes('fake-token-value'));
  done(s);
}
{
  const s = scenario({ outcome: 'skipped', elapsed: 5, dirty: false });
  t('a skipped Claude step (an earlier step failed) is not a timeout and saves nothing', s.outputs.timed_out === 'false' && !s.outputs.wip_branch);
  done(s);
}

console.log(fails ? `\nclaudeRunSave: FAIL (${fails})` : '\nclaudeRunSave: PASS');
process.exit(fails ? 1 : 0);
